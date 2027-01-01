"use strict";
const {buildOwnerDebtAnalysis}=require("./ownerDebtAnalysisService");
const OWNER="Mr Charles Agyapong";
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function dateFilter(column,from,to,args){let sql="";if(from){sql+=" AND "+column+">=?";args.push(from);}if(to){sql+=" AND "+column+"<DATE_ADD(?,INTERVAL 1 DAY)";args.push(to);}return sql;}
function bad(message,statusCode=400){return Object.assign(Error(message),{statusCode});}
async function buildOwnerDebtReport({branchId,query={},database,loadSites}){
 const b=Number(branchId);if(!Number.isSafeInteger(b)||b<1)throw bad("Select a store.");
 const from=String(query.from||""),to=String(query.to||""),site=String(query.site||"");
 if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw bad("Invalid date range.");
 const all=await loadSites(b),selected=site?all.filter(s=>s.id===Number(site)):all;
 if(site&&!selected.length)throw bad("Selected site is not assigned to this owner.");
 const ids=selected.map(s=>s.id);
 const db=await database.getConnection();
 let stage="begin_snapshot";
 try{
 await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
 await db.query("START TRANSACTION READ ONLY");
 stage="report_date";
 const [clock]=await db.query("SELECT UTC_DATE() AS today");
 const today=String(clock[0].today instanceof Date?clock[0].today.toISOString():clock[0].today).slice(0,10);
 let totals=[],debts=[],payments=[],openDebts=[];
 if(ids.length){
 const match=" d.branch_id=? AND COALESCE(s.customer_id,d.customer_id) IN ("+ids.map(()=>"?").join(",")+")";
 const join=" FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id";
 const base=[b,...ids];
 stage="site_totals";
 [totals]=await db.query("SELECT COALESCE(s.customer_id,d.customer_id) customer_id,COUNT(*) receipt_count,SUM(d.amount_owed) owed,SUM(d.amount_paid) paid,SUM(d.balance) balance,SUM(d.balance>0) open_receipts,SUM(CASE WHEN d.balance>0 AND d.due_date<CURRENT_DATE THEN d.balance ELSE 0 END) overdue_balance,SUM(d.balance>0 AND d.due_date<CURRENT_DATE) overdue_count,MIN(CASE WHEN d.balance>0 THEN d.due_date END) next_due_date,SUM(CASE WHEN d.balance>0 AND d.due_date IS NULL THEN d.balance ELSE 0 END) undated_balance,SUM(d.amount_owed-d.amount_paid-d.balance) reconciliation_difference"+join+" WHERE "+match+" GROUP BY COALESCE(s.customer_id,d.customer_id)",base);
 stage="debt_receipts";
 const args=[...base];[debts]=await db.query("SELECT d.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status"+join+" WHERE "+match+dateFilter("d.created_at",from,to,args)+" ORDER BY d.created_at DESC,d.id DESC LIMIT 10001",args);
 stage="payment_history";
 const pa=[...base];[payments]=await db.query("SELECT dp.id,dp.debt_id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,dp.paid_at,dp.amount,dp.payment_method,dp.received_by AS recorder_id,u.full_name received_by,u.username recorder_username,dp.notes"+join+" JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id LEFT JOIN users u ON u.id=dp.received_by WHERE "+match+dateFilter("dp.paid_at",from,to,pa)+" ORDER BY dp.paid_at DESC,dp.id DESC LIMIT 10001",pa);
 stage="open_debts";
 [openDebts]=await db.query("SELECT d.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status"+join+" WHERE "+match+" AND d.balance>0 ORDER BY d.due_date IS NULL,d.due_date,d.id LIMIT 10001",base);
 if([debts,payments,openDebts].some(r=>r.length>10000))throw bad("Report exceeds 10,000 detail rows. Narrow the site or date selection.",422);
 }
 await db.commit();
 return {owner:OWNER,from,to,sites:all,as_of:today,...buildOwnerDebtAnalysis({selected,totals,debts,payments,openDebts,today})};
 }catch(e){await db.rollback().catch(()=>{});e.ownerDebtStage=stage;throw e;}finally{db.release();}
}

module.exports={buildOwnerDebtReport};
