"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireOwnerDebtAdmin}=require("../middleware/ownerDebtAdminMiddleware");
const {writeAuditEvent}=require("../services/auditTrailService");
const {sendAuditExport}=require("../services/sparePartsAuditExportService");
const {OWNER,sites,assign}=require("../services/ownerDebtPortfolioService");
const router=express.Router();
router.use(requireOwnerDebtAdmin);
const branch=req=>Number(req.user?.branch_id||req.user?.default_branch_id);
const col=(key,label,width=1)=>({key,label,width});
const {buildOwnerDebtReport}=require("../services/ownerDebtReportService");
const report=req=>buildOwnerDebtReport({branchId:branch(req),query:req.query,database:pool,loadSites:sites});
function fail(res,e){console.warn("Owner portfolio",JSON.stringify({code:e.code||e.name,stage:e.ownerDebtStage||"request"}));if(res.headersSent)return res.end();return res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Owner debt information unavailable."});}
router.get("/sites",async(req,res)=>{try{res.json({sites:await sites(branch(req))});}catch(e){fail(res,e);}});
router.get("/candidates",async(req,res)=>{try{const q=String(req.query.q||"").trim().slice(0,100);const [rows]=await pool.query("SELECT id,name FROM customers WHERE branch_id=? AND name LIKE ? ORDER BY name,id LIMIT 100",[branch(req),"%"+q+"%"]);res.json({customers:rows});}catch(e){fail(res,e);}});
router.post("/sites",async(req,res)=>{try{const id=Number(req.body.customer_id),b=branch(req),enabled=req.body.enabled;if(!Number.isSafeInteger(id)||id<1||typeof enabled!=="boolean")return res.status(400).json({message:"Select a customer and assignment."});if(!await assign(b,id,enabled,req.user.id))return res.status(404).json({message:"Customer not found in this store."});await writeAuditEvent({req,branchId:b,userId:req.user.id,action:"OWNER_DEBT_SITE_ASSIGNMENT",entityType:"customer",entityId:String(id),outcome:"success",severity:"high",details:enabled?"Assigned to owner debt portfolio":"Removed from owner debt portfolio"});res.json({sites:await sites(b)});}catch(e){fail(res,e);}});
router.get("/report",async(req,res)=>{try{const r=await report(req);res.set("Cache-Control","no-store");res.json(r);}catch(e){fail(res,e);}});
router.get("/export",async(req,res)=>{try{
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
