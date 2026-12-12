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
const {buildOwnerDebtAnalysis}=require("../services/ownerDebtAnalysisService");
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function dateFilter(column,from,to,args){let sql="";if(from){sql+=" AND "+column+">=?";args.push(from);}if(to){sql+=" AND "+column+"<DATE_ADD(?,INTERVAL 1 DAY)";args.push(to);}return sql;}
function bad(message,statusCode=400){return Object.assign(Error(message),{statusCode});}
async function report(req){
 const b=branch(req);if(!Number.isSafeInteger(b)||b<1)throw bad("Select a store.");
 const from=String(req.query.from||""),to=String(req.query.to||""),site=String(req.query.site||"");
 if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw bad("Invalid date range.");
 const all=await sites(b),selected=site?all.filter(s=>s.id===Number(site)):all;
 if(site&&!selected.length)throw bad("Selected site is not assigned to this owner.");
 const ids=selected.map(s=>s.id);
 const db=await pool.getConnection();
 try{
 await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
 await db.query("START TRANSACTION READ ONLY");
 const [clock]=await db.query("SELECT CURRENT_DATE AS today,UTC_TIMESTAMP() AS generated");
 const today=String(clock[0].today instanceof Date?clock[0].today.toISOString():clock[0].today).slice(0,10);
 let totals=[],debts=[],payments=[],openDebts=[];
 if(ids.length){
 const match=" d.branch_id=? AND COALESCE(s.customer_id,d.customer_id) IN ("+ids.map(()=>"?").join(",")+")";
 const join=" FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id";
 const base=[b,...ids];
 [totals]=await db.query("SELECT COALESCE(s.customer_id,d.customer_id) customer_id,COUNT(*) receipt_count,SUM(d.amount_owed) owed,SUM(d.amount_paid) paid,SUM(d.balance) balance,SUM(d.balance>0) open_receipts,SUM(CASE WHEN d.balance>0 AND d.due_date<CURRENT_DATE THEN d.balance ELSE 0 END) overdue_balance,SUM(d.balance>0 AND d.due_date<CURRENT_DATE) overdue_count,MIN(CASE WHEN d.balance>0 THEN d.due_date END) next_due_date,SUM(CASE WHEN d.balance>0 AND d.due_date IS NULL THEN d.balance ELSE 0 END) undated_balance,SUM(d.amount_owed-d.amount_paid-d.balance) reconciliation_difference"+join+" WHERE "+match+" GROUP BY COALESCE(s.customer_id,d.customer_id)",base);
 const args=[...base];[debts]=await db.query("SELECT d.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status"+join+" WHERE "+match+dateFilter("d.created_at",from,to,args)+" ORDER BY d.created_at DESC,d.id DESC LIMIT 10001",args);
 const pa=[...base];[payments]=await db.query("SELECT dp.id,dp.debt_id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,dp.paid_at,dp.amount,dp.payment_method,dp.received_by AS recorder_id,u.full_name received_by,u.username recorder_username,dp.notes"+join+" JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id LEFT JOIN users u ON u.id=dp.received_by WHERE "+match+dateFilter("dp.paid_at",from,to,pa)+" ORDER BY dp.paid_at DESC,dp.id DESC LIMIT 10001",pa);
 [openDebts]=await db.query("SELECT d.id,COALESCE(s.customer_id,d.customer_id) customer_id,s.receipt_number,d.created_at,d.due_date,d.amount_owed,d.amount_paid,d.balance,d.status"+join+" WHERE "+match+" AND d.balance>0 ORDER BY d.due_date IS NULL,d.due_date,d.id LIMIT 10001",base);
 if([debts,payments,openDebts].some(r=>r.length>10000))throw bad("Report exceeds 10,000 detail rows. Narrow the site or date selection.",422);
 }
 await db.commit();
 return {owner:OWNER,from,to,sites:all,as_of:today,...buildOwnerDebtAnalysis({selected,totals,debts,payments,openDebts,today})};
 }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
}
function fail(res,e){console.warn("Owner portfolio",e.code||e.name);if(res.headersSent)return res.end();return res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Owner debt information unavailable."});}
router.get("/sites",role,async(req,res)=>{try{res.json({sites:await sites(branch(req))});}catch(e){fail(res,e);}});
router.get("/candidates",requireRole("admin"),async(req,res)=>{try{const q=String(req.query.q||"").trim().slice(0,100);const [rows]=await pool.query("SELECT id,name FROM customers WHERE branch_id=? AND name LIKE ? ORDER BY name,id LIMIT 100",[branch(req),"%"+q+"%"]);res.json({customers:rows});}catch(e){fail(res,e);}});
router.post("/sites",requireRole("admin"),async(req,res)=>{try{const id=Number(req.body.customer_id),b=branch(req),enabled=req.body.enabled;if(!Number.isSafeInteger(id)||id<1||typeof enabled!=="boolean")return res.status(400).json({message:"Select a customer and assignment."});if(!await assign(b,id,enabled,req.user.id))return res.status(404).json({message:"Customer not found in this store."});await writeAuditEvent({req,branchId:b,userId:req.user.id,action:"OWNER_DEBT_SITE_ASSIGNMENT",entityType:"customer",entityId:String(id),outcome:"success",severity:"high",details:enabled?"Assigned to owner debt portfolio":"Removed from owner debt portfolio"});res.json({sites:await sites(b)});}catch(e){fail(res,e);}});
router.get("/report",role,async(req,res)=>{try{const r=await report(req);res.set("Cache-Control","no-store");res.json(r);}catch(e){fail(res,e);}});
router.get("/export",role,async(req,res)=>{try{
 const r=await report(req),format=String(req.query.format||"xlsx"),view=String(req.query.view||"all");
 const debtCols=[col("site","Site",2),col("id","Debt ID"),col("receipt_number","Receipt"),col("created_at","Created",2),col("due_date","Due date"),col("amount_owed","Debt GHS"),col("amount_paid","Paid GHS"),col("balance","Current balance GHS"),col("status","Status")];
 const paymentCols=[col("site","Site",2),col("id","Payment allocation ID"),col("debt_id","Debt ID"),col("receipt_number","Receipt"),col("reference","Payment reference",2),col("paid_at","Paid at UTC",2),col("amount","Amount GHS"),col("payment_method","Method"),col("recorder_id","Recorder ID"),col("received_by","Recorded by",2),col("notes","Notes",3)];
 const aggCols=[col("label","Group",3),col("count","Allocation count"),col("amount","Amount GHS")];
 const groups={
 sites:{name:"Site Summary",columns:[col("name","Site",2),col("all_time_owed","Lifetime debt GHS"),col("all_time_paid","Lifetime paid GHS"),col("current_balance","Current balance GHS"),col("period_debt","Debt created in period GHS"),col("period_payments","Payments in period GHS"),col("open_receipts","Open receipts"),col("overdue_balance","Overdue balance GHS"),col("next_due_date","Next due"),col("reconciliation_difference","Recorded balance difference GHS")],rows:r.rows},
 debts:{name:"Debt Receipts",columns:debtCols,rows:r.debts},
 payments:{name:"Payment History",columns:paymentCols,rows:r.payments},
 open:{name:"Current Open Debts",columns:debtCols,rows:r.open_debts},
 dates:{name:"Payments by Date",columns:aggCols,rows:r.by_date},
 staff:{name:"Payments by Recorder",columns:aggCols,rows:r.by_recorder},
 methods:{name:"Payments by Method",columns:aggCols,rows:r.by_method},
 aging:{name:"Current Debt Aging",columns:[col("label","Due-date aging"),col("count","Open receipts"),col("amount","Outstanding GHS")],rows:r.aging}};
 if(!["xlsx","pdf","word","docx"].includes(format)||!(view==="all"||Object.hasOwn(groups,view)))return res.status(400).json({message:"Invalid export type."});
 const selected=view==="all"?Object.values(groups):[groups[view]];
 if(format==="xlsx"){
 const buffer=await require("../services/ownerDebtWorkbookService").buildOwnerDebtWorkbook(r,selected,{view,store:"Store "+branch(req),preparedBy:req.user.full_name});
 res.set({"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","Content-Disposition":`attachment; filename="CHALIN03-Owner-Debt-${view}.xlsx"`,"Cache-Control":"private, no-store"});return res.send(buffer);
 }
 if(format==="word"||format==="docx"){
 const buffer=await require("../services/managementDocxWriter").buildManagementDocx({title:"Owner debt | "+OWNER,description:"Current balances as of "+r.as_of+"; payments and new debt filtered by their own dates. Payment counts represent allocations.",branch:"Store "+branch(req),period:(r.from||"Earliest")+" to "+(r.to||"Latest"),generatedBy:req.user.full_name,dashboardCards:[{label:"Outstanding now",value:"GHS "+r.totals.current_balance.toFixed(2)},{label:"Lifetime debt",value:"GHS "+r.totals.all_time_owed.toFixed(2)},{label:"Lifetime recorded paid",value:"GHS "+r.totals.all_time_paid.toFixed(2)},{label:"Payments in period",value:"GHS "+r.totals.period_payments.toFixed(2)},{label:"Overdue now",value:"GHS "+r.totals.overdue_balance.toFixed(2)}],rows:[],columns:[],sections:selected});
 res.set({"Content-Type":"application/vnd.openxmlformats-officedocument.wordprocessingml.document","Content-Disposition":`attachment; filename="CHALIN03-Owner-Debt-${view}.docx"`,"Cache-Control":"private, no-store"});return res.send(buffer);
 }
 const main=selected[0];return await sendAuditExport(res,{format:format==="word"?"docx":format,title:"CHALIN03 | Owner debt — "+OWNER,description:"Separate owner-site accounts. Current and lifetime figures are as of "+r.as_of+"; date filters apply independently to debt creation and payment dates. Payment counts are allocations, not unique cash receipts. No transaction changes.",period:(r.from||"Earliest")+" to "+(r.to||"Latest"),fromDate:r.from,toDate:r.to,branch:"Store "+branch(req),generatedBy:req.user.full_name,filename:"owner-debt-"+view,primarySectionName:main.name,columns:main.columns,rows:main.rows,sections:selected.slice(1),metrics:Object.entries(r.totals).map(([k,v])=>[k.replaceAll("_"," "),v])});
 }catch(e){fail(res,e);}});
module.exports=router;
