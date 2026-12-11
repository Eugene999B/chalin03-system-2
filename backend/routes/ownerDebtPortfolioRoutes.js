"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireRole}=require("../middleware/roleMiddleware");
const {writeAuditEvent}=require("../services/auditTrailService");
const {sendAuditExport}=require("../services/sparePartsAuditExportService");
const {OWNER,sites,assign}=require("../services/ownerDebtPortfolioService");
const router=express.Router();
const role=requireRole("admin","manager","auditor");
const branch=req=>Number(req.user?.branch_id||req.user?.default_branch_id);
const col=(key,label,width=1)=>({key,label,width});
const money=x=>Math.round(Number(x||0)*100)/100;
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function dateFilter(column,from,to,args){let sql="";if(from){sql+=" AND "+column+">=?";args.push(from);}if(to){sql+=" AND "+column+"<DATE_ADD(?,INTERVAL 1 DAY)";args.push(to);}return sql;}
async function report(req){
 const b=branch(req);if(!Number.isInteger(b)||b<1)throw Object.assign(Error("Select a store."),{statusCode:400});
 const from=String(req.query.from||""),to=String(req.query.to||"");
 if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw Object.assign(Error("Invalid date range."),{statusCode:400});
 const all=await sites(b),selected=req.query.site?all.filter(s=>s.id===Number(req.query.site)):all;
 const idList=selected.map(s=>s.id), rows=selected.map(s=>({...s,current_balance:0,all_time_owed:0,all_time_paid:0,period_debt:0,period_payments:0,open_receipts:0}));
 let debts=[],payments=[];
 if(idList.length){
 const match=" d.branch_id=? AND COALESCE(s.customer_id,d.customer_id) IN ("+idList.map(()=>"?").join(",")+")";
 const join=" FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id";
 const [totals]=await pool.query("SELECT COALESCE(s.customer_id,d.customer_id) customer_id,SUM(d.amount_owed) owed,SUM(d.amount_paid) paid,SUM(d.balance) balance,SUM(d.balance>0) open_receipts"+join+" WHERE "+match+" GROUP BY COALESCE(s.customer_id,d.customer_id)",[b,...idList]);
 for(const row of rows){const t=totals.find(x=>Number(x.customer_id)===row.id);if(t)Object.assign(row,{current_balance:money(t.balance),all_time_owed:money(t.owed),all_time_paid:money(t.paid),open_receipts:Number(t.open_receipts)});}
 const args=[b,...idList];[debts]=await pool.query("SELECT d.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status"+join+" WHERE "+match+dateFilter("d.created_at",from,to,args)+" ORDER BY d.created_at DESC,d.id DESC LIMIT 10001",args);
 const pa=[b,...idList];[payments]=await pool.query("SELECT dp.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,dp.paid_at,dp.amount,dp.payment_method,u.full_name received_by"+join+" JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id LEFT JOIN users u ON u.id=dp.received_by WHERE "+match+dateFilter("dp.paid_at",from,to,pa)+" ORDER BY dp.paid_at DESC,dp.id DESC LIMIT 10001",pa);
 if(debts.length>10000||payments.length>10000)throw Object.assign(Error("Select a shorter date range (maximum 10,000 rows)."),{statusCode:422});
 for(const d of debts){const r=rows.find(x=>x.id===Number(d.customer_id));d.site=r.name;d.created_at=String(d.created_at instanceof Date?d.created_at.toISOString():d.created_at);d.due_date=d.due_date instanceof Date?d.due_date.toISOString().slice(0,10):String(d.due_date||"");for(const k of ["amount_owed","amount_paid","balance"])d[k]=money(d[k]);r.period_debt=money(r.period_debt+d.amount_owed);}
 for(const p of payments){const r=rows.find(x=>x.id===Number(p.customer_id));p.site=r.name;p.paid_at=p.paid_at instanceof Date?p.paid_at.toISOString():String(p.paid_at);p.amount=money(p.amount);r.period_payments=money(r.period_payments+p.amount);}
 }
 return {owner:OWNER,from,to,sites:all,rows,debts,payments,totals:Object.fromEntries(["current_balance","all_time_owed","all_time_paid","period_debt","period_payments","open_receipts"].map(k=>[k,money(rows.reduce((n,r)=>n+r[k],0))]))};
}
function fail(res,e){console.warn("Owner portfolio",e.code||e.name);if(res.headersSent)return res.end();return res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Owner debt information unavailable."});}
router.get("/sites",async(req,res)=>{try{res.json({sites:await sites(branch(req))});}catch(e){fail(res,e);}});
router.get("/candidates",requireRole("admin"),async(req,res)=>{try{const q=String(req.query.q||"").trim().slice(0,100);const [rows]=await pool.query("SELECT id,name FROM customers WHERE branch_id=? AND name LIKE ? ORDER BY name,id LIMIT 100",[branch(req),"%"+q+"%"]);res.json({customers:rows});}catch(e){fail(res,e);}});
router.post("/sites",requireRole("admin"),async(req,res)=>{try{const id=Number(req.body.customer_id),b=branch(req),enabled=req.body.enabled;if(!Number.isSafeInteger(id)||id<1||typeof enabled!=="boolean")return res.status(400).json({message:"Select a customer and assignment."});if(!await assign(b,id,enabled,req.user.id))return res.status(404).json({message:"Customer not found in this store."});await writeAuditEvent({req,branchId:b,userId:req.user.id,action:"OWNER_DEBT_SITE_ASSIGNMENT",entityType:"customer",entityId:String(id),outcome:"success",severity:"high",details:enabled?"Assigned to owner debt portfolio":"Removed from owner debt portfolio"});res.json({sites:await sites(b)});}catch(e){fail(res,e);}});
router.get("/report",role,async(req,res)=>{try{const r=await report(req);res.set("Cache-Control","no-store");res.json(r);}catch(e){fail(res,e);}});
router.get("/export",role,async(req,res)=>{try{
 const r=await report(req),format=String(req.query.format||"xlsx"),view=String(req.query.view||"all");
 if(!["xlsx","pdf","word","docx"].includes(format)||!["all","sites","debts","payments"].includes(view))return res.status(400).json({message:"Invalid export type."});
 const groups=[{name:"Site Summary",columns:[col("name","Site",2),col("all_time_owed","Lifetime debt GHS"),col("all_time_paid","Lifetime paid GHS"),col("current_balance","Current balance GHS"),col("period_debt","Debt created in period GHS"),col("period_payments","Payments in period GHS"),col("open_receipts","Open receipts")],rows:r.rows},{name:"Debt Receipts",columns:[col("site","Site",2),col("receipt_number","Receipt"),col("created_at","Created",2),col("due_date","Due date"),col("amount_owed","Debt GHS"),col("amount_paid","Paid GHS"),col("balance","Current balance GHS"),col("status","Status")],rows:r.debts},{name:"Payment History",columns:[col("site","Site",2),col("receipt_number","Receipt"),col("paid_at","Paid at",2),col("amount","Amount GHS"),col("payment_method","Method"),col("received_by","Received by",2)],rows:r.payments}];
 const selected=view==="all"?groups:[groups[["sites","debts","payments"].indexOf(view)]];
 const main=selected[0];return await sendAuditExport(res,{format:format==="word"?"docx":format,title:"CHALIN03 | Owner debt — "+OWNER,description:"Separate site accounts. Current and lifetime balances are not historical closing balances. Debt period uses creation date; payment period uses payment date. No transactions are changed.",period:(r.from||"Earliest")+" to "+(r.to||"Latest"),fromDate:r.from,toDate:r.to,branch:"Store "+branch(req),generatedBy:req.user.full_name,filename:"owner-debt-"+view,primarySectionName:main.name,columns:main.columns,rows:main.rows,sections:selected.slice(1),metrics:Object.entries(r.totals)});
 }catch(e){fail(res,e);}});
module.exports=router;
