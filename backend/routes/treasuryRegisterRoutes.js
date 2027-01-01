"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requirePermission}=require("../middleware/permissionMiddleware");
const {writeAuditEvent}=require("../services/auditTrailService");
const {sendAuditExport}=require("../services/sparePartsAuditExportService");
const service=require("../services/treasuryRegisterService");
const {sendTreasuryStatementPdf}=require("../services/treasuryStatementPdf");
const {changeStatus}=require("../services/bankDepositService");
const router=express.Router({mergeParams:true});
const kind=req=>req.params.kind;
const branch=req=>req.sparePartsBranch.id;
const handler=fn=>async(req,res)=>{res.set("Cache-Control","private,no-store");try{await fn(req,res);}catch(e){console.warn("Treasury register",e.code||e.name);if(res.headersSent)return res.end();res.status(e.statusCode||(e.code==="ER_NO_SUCH_TABLE"?503:500)).json({message:e.statusCode?e.message:e.code==="ER_NO_SUCH_TABLE"?"The account register migration has not been installed.":"Unable to complete the account register request."});}};
router.use((req,res,next)=>{if(!["bank","momo"].includes(kind(req)))return res.status(404).json({message:"Unknown register."});if(!service.canRecord(req.user))return res.status(403).json({message:"Recording access required."});return requirePermission(kind(req)==="bank"?"page.spare_parts.bank_deposits.view":"page.spare_parts.momo_accounts.view")(req,res,next);});
function reviewer(req,res,next){if(!service.canReview(req.user))return res.status(403).json({message:"Only administrators and auditors can view analysis, reconciliation and statements."});next();}
const audit=req=>async(connection,id,action)=>{const result=await writeAuditEvent({connection,req,branchId:branch(req),userId:req.user.id,entityType:"treasury_"+kind(req),entityId:String(id),action,details:action+" #"+id,severity:"notice"});if(!result)throw Error("Treasury audit write unavailable");};
router.get("/accounts",handler(async(req,res)=>res.json({accounts:await service.listAccounts(pool,branch(req),kind(req),req.user)})));
router.post("/accounts",reviewer,handler(async(req,res)=>res.status(201).json(await service.createAccount(pool,branch(req),kind(req),req.user,req.body,audit(req)))));
router.post("/transactions",handler(async(req,res)=>res.status(201).json(await service.record(pool,branch(req),kind(req),req.user,req.body,audit(req)))));
router.get("/report",reviewer,handler(async(req,res)=>res.json(await service.report(pool,branch(req),kind(req),req.user,req.query))));
router.post("/accounts/:accountId/transactions/:id/:action",reviewer,handler(async(req,res)=>res.json(await service.review(pool,branch(req),kind(req),req.user,req.params.accountId,req.params.id,req.params.action,req.body,audit(req)))));
router.post("/reconciliations",reviewer,handler(async(req,res)=>res.status(201).json(await service.reconcile(pool,branch(req),kind(req),req.user,req.body,audit(req)))));
router.get("/legacy-accounts",reviewer,handler(async(req,res)=>{
 if(kind(req)!=="bank")return res.status(404).json({message:"Not a bank register."});
 const [rows]=await pool.query("SELECT MIN(d.bank_name) provider,d.account_last4,MIN(d.account_name) account_name,DATE_FORMAT(MIN(d.deposit_date),'%Y-%m-%d') earliest,COUNT(*) count FROM bank_deposits d LEFT JOIN treasury_accounts a ON a.branch_id=d.branch_id AND a.kind='bank' AND a.provider_key=d.bank_key AND a.account_last4=d.account_last4 WHERE d.branch_id=? AND a.id IS NULL GROUP BY d.bank_key,d.account_last4 ORDER BY provider,d.account_last4",[branch(req)]);
 res.json({accounts:rows});
}));
router.post("/legacy/:id/:action",reviewer,handler(async(req,res)=>{
 if(kind(req)!=="bank")return res.status(404).json({message:"Not a bank register."});
 res.json(await changeStatus(pool,branch(req),req.user,req.params.id,req.params.action,req.body,audit(req)));
}));
const col=(key,label,width=1)=>({key,label,width});
function numeric(v){const n=Number(v);return Number.isSafeInteger(Math.round(n*100))?n:v;}
function exportRows(rows){return rows.map(x=>({date:x.transaction_date,time:x.transaction_time||"Not supplied",type:x.transaction_type.replaceAll("_"," "),reference:x.provider_transaction_id||x.reference,counterparty:x.counterparty,narration:x.narration,credit:numeric(x.credit),debit:numeric(x.debit),charges:numeric(x.fee),balance_before:numeric(x.balance_before),balance:numeric(x.balance),value_date:x.value_date?String(x.value_date).slice(0,10):"",provider_id:x.provider_transaction_id,provider_ref:x.provider_reference,sender:x.sender_name,sender_suffix:x.sender_suffix,recipient:x.recipient_name,recipient_suffix:x.recipient_suffix,channel:x.channel,provider_before:x.provider_balance_before==null?"":numeric(x.provider_balance_before),provider_after:x.provider_balance_after==null?"":numeric(x.provider_balance_after),before_variance:x.before_variance==null?"":numeric(x.before_variance),after_variance:x.after_variance==null?"":numeric(x.after_variance),status:x.status,recorded_by:x.recorded_by_name,evidence:x.evidence_reference,verification:x.verification_reference,void_reason:x.void_reason,record_id:x.source+" #"+x.id,notes:x.notes}));}
router.get("/export",reviewer,handler(async(req,res)=>{
 const format=req.query.format||"pdf",mode=req.query.mode||"statement";if(!["pdf","xlsx","docx"].includes(format)||!["statement","analysis"].includes(mode))return res.status(400).json({message:"Invalid export format or report type."});
 const r=await service.report(pool,branch(req),kind(req),req.user,req.query),a=r.account,isStatement=mode==="statement",display=kind(req)==="bank"?"Bank":"MoMo",title="CHALIN03 "+display+(isStatement?" Statement":" Account Analysis");
 if(isStatement&&format==="pdf")return sendTreasuryStatementPdf(res,{report:r,kind:kind(req),branch:req.sparePartsBranch.branch_code+" — "+req.sparePartsBranch.name,generatedBy:req.user.full_name||req.user.username});
 const rows=exportRows(r.rows.filter(x=>!isStatement||x.status!=="voided"));
 const columns=[col("date","Date",1.2),col("type","Transaction",1.4),col("counterparty","Source / recipient",2),col("reference","Transaction ID / ref",2),col("credit","Credit GHS"),col("debit","Debit GHS"),col("charges","Fees GHS"),col("balance_before","Before GHS"),col("balance","After GHS"),col("status","Status")];
 const breakdownCols=[col("label","Group",2),col("count","Transactions"),col("inflow","Received GHS"),col("outflow","Sent GHS"),col("charges","Charges GHS"),col("net","Net GHS")];
 const sections=isStatement?[]:Object.entries(r.breakdown).map(([key,value])=>({name:"By "+key,columns:breakdownCols,rows:value.map(x=>({...x,inflow:numeric(x.inflow),outflow:numeric(x.outflow),charges:numeric(x.charges),net:numeric(x.net)}))}));
 if(!isStatement){sections.push({name:"Audit evidence (including voided entries)",columns:[col("record_id","Record"),col("reference","Reference",2),col("recorded_by","Recorded by",2),col("evidence","Evidence",2),col("verification","Statement reference",2),col("void_reason","Void reason",2),col("notes","Notes",2)],rows});sections.push({name:"Reconciliation snapshots",columns:[col("from_date","From"),col("to_date","To"),col("internal_opening","Internal opening"),col("external_opening","Original opening"),col("internal_closing","Internal closing"),col("external_closing","Original closing"),col("pending_count","Pending"),col("statement_reference","Statement ref",2),col("reviewed_by_name","Reviewer",2),col("notes","Notes",2)],rows:r.reconciliations});}
 await sendAuditExport(res,{format,title,description:"Internal CHALIN03 accounting evidence; not issued by a bank or mobile money provider. Compare to the original statement. Opening balance is based on recorded evidence. Pending items are included; voided items do not affect balances. Transactions are not automatically posted to sales, expenses or external accounts. Date/time is Ghana UTC; unknown times are displayed as not supplied.",period:r.period.from+" to "+r.period.to,fromDate:r.period.from,toDate:r.period.to,branch:req.sparePartsBranch.branch_code+" — "+req.sparePartsBranch.name,generatedBy:req.user.full_name||req.user.username,filename:"CHALIN03-"+kind(req)+"-"+mode+"-"+r.period.from+"-"+r.period.to,primarySectionName:isStatement?"Statement transactions":"Transaction analysis",columns,rows,sections,metrics:[["Provider",a.provider],["Account name",a.account_name],["Account suffix","**** "+a.account_last4],["Opening balance GHS",numeric(r.opening)],["Total received GHS",numeric(r.inflow)],["Total sent GHS",numeric(r.outflow)],["Charges GHS",numeric(r.charges)],["Closing balance GHS",numeric(r.closing)],["Awaiting verification",r.pending],["Verified",r.verified],["Voided (excluded)",r.voided],["Balance foundation",a.opening_date+" / "+a.opening_reference]]});
}));
module.exports=router;
