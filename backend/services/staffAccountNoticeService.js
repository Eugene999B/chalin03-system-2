"use strict";
const crypto=require("node:crypto");
const {pool}=require("../config/db");
const {normalizeGhanaPhone,getSmsConfig}=require("./smsService");
const {sendSmsAlertToPhone,writeSmsLogSafe}=require("./smsAlertService");
const ROLES={admin:"Administrator",manager:"Manager",staff:"Staff",cashier:"Cashier",auditor:"Auditor",salesperson:"Salesperson",sales_person:"Salesperson"};
const roleName=r=>ROLES[String(r||"").toLowerCase()]||"Staff";
function noticeText(event,details={}){
 const role=roleName(details.role);
 const messages={
 current_status:"Your current CHALIN03 staff role is "+role+". Sign in to review your assigned access.",
 created:"Your staff account has been created. Assigned role: "+role+". Contact your administrator for secure setup.",
 enrolled:"Your Authenticator setup is complete. Your account is ready. Assigned role: "+role+". Keep your recovery codes private.",
 role_change_confirmed:"You changed staff account #"+Number(details.targetId)+" from "+roleName(details.previousRole)+" to "+roleName(details.targetRole)+". The role update was saved.",
 role_changed:"Your staff role changed from "+roleName(details.previousRole)+" to "+role+". Sign in again to review your access.",
 activated:"Your staff account was activated. Assigned role: "+role+". Complete any required security setup before use.",
 disabled:"Your staff account was disabled. Contact your administrator if this was unexpected.",
 offboarded:"Your staff access has been revoked. Contact your administrator for assistance.",
 profile_changed:"Your account details or assigned store access were updated. Review your account in CHALIN03.",
 phone_changed:"The registered phone number on your CHALIN03 staff account was changed.",
 permissions_changed:"Your system permissions were updated. Review your access when you next sign in.",
 delegation_granted:"Your delegated administrator authority was granted or updated. Sign in again to review your access.",
 delegation_revoked:"Your delegated administrator authority was revoked. Sign in again to review your remaining access.",
 authenticator_rotated:"Your Authenticator was replaced. Previous recovery codes and keys are no longer valid.",
 authenticator_reset:"Your Authenticator was reset by an administrator. Verify your registered phone and set up Authenticator again.",
 account_unlocked:"Your account login restrictions were cleared. Your existing Authenticator remains in use.",
 passkey_added:"A new passkey was added to your account.",
 passkey_removed:"A passkey was removed from your account.",
 password_reset:"Your account credentials were reset by an administrator."
 };
 if(!Object.prototype.hasOwnProperty.call(messages,event))return null;
 return "CHALIN03: "+messages[event]+" If unexpected, contact your administrator. Never share security codes.";
}
function profileEvent(before,after,{passwordChanged=false}={}){
 const branches=u=>(u?.branches||[]).map(b=>Number(b.id||b.branch_id)).sort((a,b)=>a-b).join(",");
 const oldPhone=normalizeGhanaPhone(before?.phone),newPhone=normalizeGhanaPhone(after?.phone);
 const phoneChanged=oldPhone!==newPhone;
 const roleChanged=String(before?.role||"").toLowerCase()!==String(after?.role||"").toLowerCase();
 const statusChanged=Boolean(Number(before?.is_active))!==Boolean(Number(after?.is_active));
 const otherChanged=["full_name","username","default_branch_id","can_access_all_branches"].some(k=>String(before?.[k]??"")!==String(after?.[k]??""))||branches(before)!==branches(after);
 return {phoneChanged,event:statusChanged?(Number(after.is_active)?"activated":"disabled"):roleChanged?"role_changed":passwordChanged?"password_reset":otherChanged?"profile_changed":phoneChanged?"phone_changed":null,previousRole:before?.role,role:after?.role};
}
async function notifyStaffAccount({userId,event,actorId=null,branchId=null,details={},previousPhone=null,reference=null},deps={}){
 const db=deps.db||pool,send=deps.send||sendSmsAlertToPhone,config=deps.config||getSmsConfig,log=deps.log||(deps.db?async()=>null:writeSmsLogSafe);
 const audit=deps.audit||(data=>console.info("Staff account SMS outcome",JSON.stringify(data)));
 try{
 if(!Number.isSafeInteger(Number(userId))||Number(userId)<1)return {status:"invalid_user"};
 const cfg=config();
 const [rows]=await db.query("SELECT id,role,default_branch_id,login_phone_normalized,phone FROM users WHERE id=? LIMIT 1",[Number(userId)]);
 const user=rows[0];if(!user)return {status:"not_found"};
 const phone=normalizeGhanaPhone(user.login_phone_normalized)||normalizeGhanaPhone(user.phone);
 const old=normalizeGhanaPhone(previousPhone);
 const message=noticeText(event,{...details,role:user.role});if(!message)return {status:"unsupported"};
 const recipients=[];
 // A changed number has not yet been proven by its new holder. Send the
 // security warning to the previous registered number only, without names.
 if(details.phoneChanged||old&&old!==phone){if(old)recipients.push([old,noticeText("phone_changed")]);}
 else if(phone)recipients.push([phone,message]);
 const ref=reference||"staff-account-"+event+"-"+crypto.randomUUID();
 // Log at the store where the account action was performed, with the target store as fallback.
 const logBranch=branchId||user.default_branch_id||1;
 const finish=(status,extra={})=>{audit({user_id:Number(userId),event,branch_id:logBranch,status,...extra});return {status,...extra};};
 if(!recipients.length||!cfg.enabled||cfg.provider==="mock"){
 const status=!recipients.length?"no_registered_phone":"sms_unavailable";
 const reason=!recipients.length?"No valid registered phone for this account notice.":"Live SMS provider is disabled or in mock mode.";
 const logId=await log({branchId:logBranch,phone:recipients[0]?.[0]||"",message:recipients[0]?.[1]||"CHALIN03 account notice could not be sent.",smsType:"security_alert",status:"failed",statusReason:reason,provider:cfg.provider,senderId:cfg.senderId,sentBy:actorId,sourceReference:ref,estimatedCredits:0});
 return finish(status,{log_id:logId||null});
 }
 const result=await Promise.allSettled(recipients.map(([to,msg])=>send({branchId:logBranch,phone:to,message:msg,smsType:"security_alert",sentBy:actorId,sourceReference:ref})));
 const value=result[0]?.status==="fulfilled"?result[0].value:null;
 const status=value?.status==="delivered"?"delivered":value?.status==="delivery_unknown"?"delivery_unknown":value?.ok?"submitted":"failed";
 return finish(status,{submitted:["submitted","delivered"].includes(status)?1:0,log_id:value?.log_id||null});
 }catch(e){console.warn("Staff account SMS unavailable:",JSON.stringify({user_id:Number(userId),event,error:e.code||e.name}));return {status:"failed"};}
}
async function notifyRoleChange({targetId,actorId,branchId,previousRole,targetRole,previousPhone=null,phoneChanged=false},deps={}){
 const sendNotice=deps.notify||notifyStaffAccount,db=deps.db||pool;
 const target=await sendNotice({userId:targetId,event:"role_changed",actorId,branchId,previousPhone,details:{previousRole,phoneChanged}},deps);
 if(Number(targetId)===Number(actorId))return {target,actor:{status:"same_account"}};
 try{
 const [rows]=await db.query("SELECT id,login_phone_normalized,phone FROM users WHERE id IN (?,?)",[targetId,actorId]);
 const phone=id=>{const u=rows.find(x=>Number(x.id)===Number(id));return normalizeGhanaPhone(u?.login_phone_normalized)||normalizeGhanaPhone(u?.phone);};
 const a=phone(actorId),t=phoneChanged?normalizeGhanaPhone(previousPhone):phone(targetId);
 if(a&&t&&a===t)return {target,actor:{status:"same_phone"}};
 const actor=await sendNotice({userId:actorId,event:"role_change_confirmed",actorId,branchId,details:{targetId,previousRole,targetRole}},deps);
 return {target,actor};
 }catch(e){console.warn("Role change confirmation unavailable",e.code||e.name);return {target,actor:{status:"failed"}};}
}
module.exports={noticeText,profileEvent,notifyStaffAccount,notifyRoleChange};
