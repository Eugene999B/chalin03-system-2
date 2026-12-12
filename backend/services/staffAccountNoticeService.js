"use strict";
const crypto=require("node:crypto");
const {pool}=require("../config/db");
const {normalizeGhanaPhone,getSmsConfig}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const ROLES={admin:"Administrator",manager:"Manager",staff:"Staff",cashier:"Cashier",auditor:"Auditor",salesperson:"Salesperson",sales_person:"Salesperson"};
const roleName=r=>ROLES[String(r||"").toLowerCase()]||"Staff";
function noticeText(event,details={}){
 const role=roleName(details.role);
 const messages={
 created:"Your staff account has been created. Assigned role: "+role+". Contact your administrator for secure setup.",
 enrolled:"Your Authenticator setup is complete. Your account is ready. Assigned role: "+role+". Keep your recovery codes private.",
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
 const db=deps.db||pool,send=deps.send||sendSmsAlertToPhone,config=deps.config||getSmsConfig;
 try{
 if(!Number.isSafeInteger(Number(userId))||Number(userId)<1)return {status:"invalid_user"};
 const cfg=config();if(!cfg.enabled||cfg.provider==="mock")return {status:"sms_unavailable"};
 const [rows]=await db.query("SELECT id,role,default_branch_id,login_phone_normalized,phone FROM users WHERE id=? LIMIT 1",[Number(userId)]);
 const user=rows[0];if(!user)return {status:"not_found"};
 const phone=normalizeGhanaPhone(user.login_phone_normalized||user.phone);
 const old=normalizeGhanaPhone(previousPhone);
 const message=noticeText(event,{...details,role:user.role});if(!message)return {status:"unsupported"};
 const recipients=[];
 // A changed number has not yet been proven by its new holder. Send the
 // security warning to the previous registered number only, without names.
 if(details.phoneChanged||old&&old!==phone){if(old)recipients.push([old,noticeText("phone_changed")]);}
 else if(phone)recipients.push([phone,message]);
 if(!recipients.length)return {status:"no_registered_phone"};
 const ref=reference||"staff-account-"+event+"-"+crypto.randomUUID();
 const result=await Promise.allSettled(recipients.map(([to,msg])=>send({branchId:user.default_branch_id||branchId||1,phone:to,message:msg,smsType:"security_alert",sentBy:actorId,sourceReference:ref})));
 const accepted=result.filter(r=>r.status==="fulfilled"&&r.value?.ok).length;
 return {status:accepted===recipients.length?"submitted":accepted?"partial":"failed",submitted:accepted};
 }catch(e){console.warn("Staff account SMS unavailable:",e.code||e.name);return {status:"failed"};}
}
module.exports={noticeText,profileEvent,notifyStaffAccount};
