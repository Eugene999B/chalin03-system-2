"use strict";
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const bad=message=>Object.assign(Error(message),{statusCode:400});
async function loadDebtHistory(database,branchId,query={}){
 const branch=Number(branchId);if(!Number.isSafeInteger(branch)||branch<1)throw bad("Choose a store.");
 const mode=String(query.mode||"receipts"),from=String(query.from||""),to=String(query.to||""),status=String(query.status||"all"),q=String(query.q||"").trim().slice(0,120);
 if(!["receipts","payments"].includes(mode)||!["all","paid","partial","unpaid","owing"].includes(status)||(from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw bad("Invalid history filters.");
 const limit=Math.min(100,Math.max(1,Math.trunc(Number(query.limit)||50))),offset=Math.min(1000000,Math.max(0,Math.trunc(Number(query.offset)||0)));
 const payment=mode==="payments";
 const customer="COALESCE(NULLIF(c.name,''),NULLIF(s.customer_name,''),d.customer_name)";
 const phone="COALESCE(NULLIF(c.phone,''),NULLIF(s.customer_phone,''),d.customer_phone)";
 const join=" FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id LEFT JOIN customers c ON c.id=COALESCE(s.customer_id,d.customer_id) AND c.branch_id=d.branch_id"+(payment?" JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id LEFT JOIN users u ON u.id=dp.received_by":"");
 const cond=["d.branch_id=?"],args=[branch],date=payment?"dp.paid_at":"d.created_at";
 if(from){cond.push(date+">=?");args.push(from);}
 if(to){cond.push(date+"<DATE_ADD(?,INTERVAL 1 DAY)");args.push(to);}
 if(status==="owing")cond.push("d.balance>0");else if(status!=="all"){cond.push("d.status=?");args.push(status);}
 if(q){const columns=[customer,phone,"d.customer_name","s.customer_name","s.receipt_number","CAST(d.id AS CHAR)",...(payment?["u.full_name","u.username","dp.notes","CAST(dp.id AS CHAR)"]:[])];cond.push("("+columns.map(c=>c+" LIKE ?").join(" OR ")+")");args.push(...columns.map(()=>"%"+q+"%"));}
 const where=" WHERE "+cond.join(" AND ");
 const db=await database.getConnection();
 try{await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");await db.query("START TRANSACTION READ ONLY");
 const [summary]=await db.query("SELECT COUNT(*) total_count,"+(payment?"COALESCE(SUM(dp.amount),0) period_payments":"COALESCE(SUM(d.amount_owed),0) total_owed,COALESCE(SUM(d.amount_paid),0) recorded_paid,COALESCE(SUM(d.balance),0) current_balance")+join+where,args);
 const fields=payment?"dp.id,dp.debt_id,dp.paid_at,dp.amount,dp.payment_method,dp.received_by,COALESCE(u.full_name,u.username,'Not recorded') recorder,dp.notes":"d.id,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status";
 const [rows]=await db.query("SELECT "+fields+","+customer+" customer_name,d.customer_name original_name,s.receipt_number"+join+where+" ORDER BY "+date+" DESC,"+(payment?"dp.id":"d.id")+" DESC LIMIT "+limit+" OFFSET "+offset,args);
 await db.commit();
 return {mode,from,to,offset,limit,summary:summary[0],rows};
 }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
}
function debtHistoryHandler(database){return async(req,res)=>{try{const r=await loadDebtHistory(database,req.user?.branch_id||req.user?.default_branch_id,req.query);res.set("Cache-Control","private,no-store");return res.json(r);}catch(e){console.warn("Debt history",e.code||e.name);return res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Debt history could not be loaded."});}}}
module.exports={loadDebtHistory,debtHistoryHandler};
