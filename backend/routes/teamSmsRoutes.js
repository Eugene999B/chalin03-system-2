"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireRole}=require("../middleware/roleMiddleware");
const {requirePermission}=require("../middleware/permissionMiddleware");
const {getSmsConfig}=require("../services/smsService");
const {liveSms,validCampaignId,enqueueCampaign,readCampaign,listCampaigns,wakeTeamSmsQueue}=require("../services/teamSmsQueueService");
const {estimateSmsSegments}=require("../services/smsReliabilityService");
const {listFinanceSmsCustomers}=require("../services/equipmentFinanceCustomerPortfolioService");
const {maskPhone}=require("../services/financeSmsCampaignService");
const {MAX_BATCH,campaignBatches,uniqueRecipients,fingerprint,chooseRecipients,messageText,manualRecipient}=require("../services/teamSmsPolicy");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("../services/saleDiscountAuthorizationService");
const handle=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const fail=(res,status,message)=>res.status(status).json({status:"error",message});
// Allow routine management reporting series without disabling bulk-SMS safeguards.
function branch(scope,req){return scope==="spare_parts"?Number(req.user.branch_id):null;}
function prefix(scope,req){return "team-sms:"+scope+":"+(branch(scope,req)||"company")+":";}
async function audience(scope,req,target){
 if(target==="manual")return {recipients:[],invalid:0,duplicates:0,truncated:false};
 if(!["staff","customers"].includes(target))throw Error("Invalid recipient type");
 let rows,truncated=false;
 if(target==="staff"){
  const where=scope==="spare_parts"?"AND (u.default_branch_id=? OR u.can_access_all_branches=1 OR EXISTS (SELECT 1 FROM user_branch_access a WHERE a.user_id=u.id AND a.branch_id=? AND a.can_access=1))":"AND EXISTS (SELECT 1 FROM user_business_access ua JOIN business_units bu ON bu.id=ua.business_unit_id WHERE ua.user_id=u.id AND ua.can_access=1 AND bu.code='equipment_hire' AND ua.access_role IN ('finance_admin','finance_manager','credit_officer','collections_officer','finance_accountant','finance_auditor','equipment_business_manager','equipment_business_accountant','equipment_business_auditor'))";
  const workspace=scope==="spare_parts"?"spare_parts":"equipment_hire";
  // Explicit communication-only exception for the verified pending administrator.
  // No user activation, authentication, permissions or workspace access is modified.
  // A disabled account with an enrolled/revoked invitation is never eligible here.
  const pendingLinda=scope==="spare_parts"
    ?" OR (u.id=17 AND LOWER(TRIM(u.full_name))='madam linda' AND u.role='admin' AND u.is_active=0 AND EXISTS (SELECT 1 FROM group_configuration g WHERE g.setting_key=CONCAT('privileged_staff_invite.',u.id) AND g.value_text='invited'))"
    :"";
  const [staff]=await pool.query("SELECT u.id,u.full_name AS name,u.phone,CASE WHEN u.is_active=0 THEN 'Admin - pending activation (SMS only)' ELSE u.role END AS category FROM users u WHERE (u.is_active=1"+pendingLinda+") AND u.primary_workspace_code=? AND u.category_assignment_status='assigned' "+where+" ORDER BY u.full_name,u.id",[workspace,...(scope==="spare_parts"?[branch(scope,req),branch(scope,req)]:[])]);
  const [owners]=await pool.query("SELECT id,full_name,role,is_active,phone FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
  const owner=owners.length===1&&hasVerifiedBossIdentity(owners[0],owners)?owners[0]:null;
  // The verified company owner is a cross-workspace communication recipient, not a change to account access.
  rows=staff.filter(r=>!owner||Number(r.id)!==Number(owner.id));
  if(owner)rows.unshift({id:owner.id,name:owner.full_name,phone:owner.phone,category:"Owner / CEO"});
 }else if(scope==="finance"){
  const p=await listFinanceSmsCustomers();
  if(!p.readiness)throw Error("Finance portfolio unavailable");
  rows=p.customers.map(r=>({id:r.customer_id||r.id,name:r.customer_name,phone:r.phone,category:r.portfolio_status}));
 }else{
  const [customers]=await pool.query("SELECT c.id,c.name,c.phone,CASE WHEN EXISTS(SELECT 1 FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id WHERE d.branch_id=c.branch_id AND COALESCE(s.customer_id,d.customer_id)=c.id AND d.balance>0) THEN 'owing' ELSE 'customer' END AS category FROM customers c WHERE c.branch_id=? ORDER BY c.name,c.id",[branch(scope,req)]);
  rows=customers;
 }
 return {...uniqueRecipients(rows),truncated};
}
function resolveSelection(data,body){
 if(body.target==="manual"){
  if(body.mode!=="manual")throw Error("Invalid manual recipient mode.");
  return [manualRecipient(body.phone)];
 }
 return chooseRecipients(data.recipients,body.mode,body.ids);
}
function publicRecipient(r){return {id:r.id,name:r.name,category:r.category,masked_phone:r.masked_phone};}
function createTeamSmsRouter(scope){
 const router=express.Router();
 router.use(requireRole("admin","manager"));
 if(scope==="finance"){
  const {hasEquipmentDivisionAccess,EQUIPMENT_DIVISIONS}=require("../security/equipmentDivisionAccess");
  router.use((req,res,next)=>hasEquipmentDivisionAccess(req.user,EQUIPMENT_DIVISIONS.FINANCE)?next():fail(res,403,"Installment Finance access required."));
  router.use(requirePermission("fleet.assets.manage"));
 }
 router.use((_req,res,next)=>{res.set("Cache-Control","no-store");next();});
 router.get("/recipients",handle(async(req,res)=>{
  let data;try{data=await audience(scope,req,req.query.target||"staff");}catch(e){return fail(res,503,"Recipient directory is unavailable; check the selected workspace.");}
  const config=getSmsConfig();
  res.json({status:"success",recipients:data.recipients.map(publicRecipient),invalid:data.invalid,duplicates:data.duplicates,truncated:data.truncated,max_batch:MAX_BATCH,live_sending:liveSms(config),background_campaigns:true,provider:config.provider});
 }));
 router.post("/preview",handle(async(req,res)=>{
  try{
   const message=messageText(req.body.message),data=await audience(scope,req,req.body.target);
   if(req.body.mode==="all"&&data.truncated)return fail(res,409,"Directory is incomplete; select a verified subset.");
   const selected=resolveSelection(data,req.body);
   if(!selected.length)return fail(res,400,"Select at least one unique recipient.");
   const metrics=estimateSmsSegments(message);
   res.json({status:"success",count:selected.length,segments_per_recipient:metrics.segment_count,estimated_credits:metrics.estimated_credits*selected.length,fingerprint:fingerprint(selected,message),campaign_batches:campaignBatches(selected,message),recipients:selected.map(publicRecipient)});
  }catch(e){return fail(res,400,req.body.target==="manual"?"Enter a valid Ghana mobile number and a message of 1 to 480 characters.":"Invalid message or recipient selection. Refresh and try again.");}
 }));
 router.get("/history",handle(async(req,res)=>{
  const [rows]=await pool.query("SELECT id,recipient_phone,message,status,provider_message_id,created_at,status_reason,source_reference FROM sms_log WHERE source_reference LIKE ? AND archived_at IS NULL ORDER BY id DESC LIMIT 150",[prefix(scope,req)+"%"]);
  res.json({status:"success",messages:rows.map(r=>({...r,recipient_phone:maskPhone(r.recipient_phone)}))});
 }));
 router.get("/campaigns",handle(async(req,res)=>{
  res.json({status:"success",campaigns:await listCampaigns(prefix(scope,req)),live_sending:liveSms(getSmsConfig())});
 }));
 router.get("/campaigns/:id",handle(async(req,res)=>{
  const campaign=await readCampaign(prefix(scope,req),req.params.id);
  if(!campaign)return fail(res,404,"Reviewed campaign not found in this workspace.");
  res.json({status:"success",campaign});
 }));
 async function queueReviewed(req,res,legacy){
  if(req.body.confirmation!=="SEND MESSAGES"||req.body.contact_eligible!==true)return fail(res,400,"Confirm recipient eligibility and type SEND MESSAGES.");
  const id=String(req.body.batch_id||"");
  if(!validCampaignId(id))return fail(res,400,"Invalid submission identifier.");
  // A retry after a lost HTTP response can look up the same confirmed campaign
  // before re-reading a directory that may have changed.
  if(!legacy){
   try{
    const existing=await readCampaign(prefix(scope,req),id,pool,String(req.body.fingerprint||"invalid"));
    if(existing){
     if(existing.message!==String(req.body.message||"").trim())return fail(res,409,"This submission identifier was used for a different campaign.");
     return res.status(202).json({status:"queued",campaign:existing,already_queued:true,message:"This campaign is already recorded. Check its progress."});
    }
   }catch(e){if(e.statusCode===409)return fail(res,409,e.message);throw e;}
  }
  const config=getSmsConfig();if(!liveSms(config))return fail(res,409,"Live SMS provider is not enabled.");
  let selected,message;
  try{
   message=messageText(req.body.message);const data=await audience(scope,req,req.body.target);
   if(req.body.mode==="all"&&data.truncated)return fail(res,409,"Directory is incomplete; select a verified subset.");
   selected=resolveSelection(data,req.body);
   if(!selected.length||(legacy&&selected.length>MAX_BATCH)||fingerprint(selected,message)!==req.body.fingerprint)return fail(res,409,"Recipient or message preview has changed. Review again.");
  }catch(e){return fail(res,400,"Invalid message or recipient selection.");}
  try{
   const result=await enqueueCampaign({prefix:prefix(scope,req),id,digest:req.body.fingerprint,recipients:selected,message,branchId:branch(scope,req),userId:req.user.id,config,legacy});
   wakeTeamSmsQueue();
   if(legacy){
    // Older clients can keep their existing workflow, but no longer wait on the SMS provider.
    const counts={};for(const row of result.results)counts[row.status]=(counts[row.status]||0)+1;
    return res.status(202).json({status:"processed",counts,results:result.results,message:"Recorded "+result.results.length+" recipients for background processing. Check delivery history for confirmed outcomes."});
   }
   res.status(202).json({status:"queued",campaign:result.campaign,already_queued:result.already_queued,message:result.already_queued?"This reviewed campaign is already recorded. Check its progress.":"Campaign queued for background processing."});
  }catch(e){
   if(e.statusCode===409)return fail(res,409,e.message);
   console.warn("Team SMS enqueue unavailable:",e?.code||e?.name||"unknown");
   return fail(res,503,"Campaign enqueue could not be verified. Check campaign progress and retry the same submission if necessary.");
  }
 }
 router.post("/campaigns",handle((req,res)=>queueReviewed(req,res,false)));
 router.post("/send",handle((req,res)=>queueReviewed(req,res,true)));
 return router;
}
module.exports={createTeamSmsRouter};
