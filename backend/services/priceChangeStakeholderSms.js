"use strict";
const crypto=require("node:crypto");
const {pool}=require("../config/db");
const {normalizeGhanaPhone}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("./saleDiscountAuthorizationService");
const { redactProductCost, hiddenMessage } = require("../security/productCostPrivacy");
// In-app evidence is inserted in the same database transaction as the manager action.
async function recordManagerRoleAlerts(connection,{branchId,actorId,reference,title,message,actionPath,sourceType,metadata}){
 for(const role of ["admin","auditor"]){
  const privatePrice=role!=="admin"&&sourceType==="product_price_change";
  await connection.query("INSERT INTO notifications (notification_key,workspace_code,branch_id,target_role,category,notification_type,severity,title,message,action_path,source_type,source_reference,status,auto_generated,occurred_at,metadata_json,created_by) VALUES (?,'spare_parts',?,?,'approval','approval_request','high',?,?,?, ?,?,'active',TRUE,NOW(),?,?) ON DUPLICATE KEY UPDATE message=VALUES(message),metadata_json=VALUES(metadata_json)",[reference+"."+role,branchId,role,title,(privatePrice?hiddenMessage:message).slice(0,1200),actionPath,sourceType,reference,JSON.stringify(privatePrice?redactProductCost(metadata,{confidential:true}):metadata),actorId]);
 }
}
async function recordManagerStakeholderAlerts(connection,change){
 const {actionPath,sourceType}=change;
 const [bosses]=await connection.query("SELECT id,full_name,role,is_active FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
 const boss=bosses[0];
 if(!hasVerifiedBossIdentity(boss,bosses))throw Object.assign(new Error("The Boss notification account could not be verified. Contact the administrator."),{statusCode:409,code:sourceType==="return_refund"?"REFUND_ALERT_OWNER_UNVERIFIED":"PRICE_ALERT_OWNER_UNVERIFIED"});
 await connection.query("INSERT INTO notifications (notification_key,workspace_code,branch_id,target_user_id,category,notification_type,severity,title,message,action_path,source_type,source_reference,status,auto_generated,occurred_at,metadata_json,created_by) VALUES (?,'spare_parts',?,?,'approval','approval_request','high',?,?,?,?,?,'active',TRUE,NOW(),?,?) ON DUPLICATE KEY UPDATE message=VALUES(message),metadata_json=VALUES(metadata_json)",[change.reference+".boss",change.branchId,boss.id,change.title,change.message.slice(0,1200),actionPath,sourceType,change.reference,JSON.stringify(change.metadata),change.actorId]);
 await recordManagerRoleAlerts(connection,change);
}
const recordManagerRefundAlerts=(connection,change)=>recordManagerStakeholderAlerts(connection,{...change,actionPath:"/returns",sourceType:"return_refund"});
async function notifyStakeholderChange({branchId,actorId,message,reference,kind="price"},db=pool,send=sendSmsAlertToPhone){
 const ref=reference||kind+"-"+crypto.randomUUID();
 try{
 const [rows]=await db.query(`SELECT DISTINCT u.id,u.full_name,u.role,u.is_active,u.phone,u.login_phone_normalized
 FROM users u LEFT JOIN user_branch_access a ON a.user_id=u.id AND a.branch_id=? AND a.can_access=1
 WHERE u.is_active=1 AND u.role IN ('admin','auditor') AND
 (u.can_access_all_branches=1 OR u.default_branch_id=? OR a.user_id IS NOT NULL)`,[branchId,branchId]);
 const [bosses]=await db.query("SELECT id,full_name,role,is_active,phone,login_phone_normalized FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
 const boss=bosses[0];if(hasVerifiedBossIdentity(boss,bosses))rows.push(boss);
 const phones=new Map(), missing=new Set();for(const u of rows){const phone=normalizeGhanaPhone(u.login_phone_normalized||u.phone);if(phone)phones.set(phone,(phones.get(phone)??true)&&u.role==="admin");else missing.add(u.id);}
 const results=await Promise.allSettled([...phones.keys()].map(phone=>send({branchId,phone,message:(kind==="refund"?"CHALIN03 REFUND ALERT: ":"CHALIN03 PRICE ALERT: ")+String(kind==="price"&&!phones.get(phone)?hiddenMessage:message).slice(0,420),smsType:"security_alert",sentBy:actorId,sourceReference:ref})));
 const submitted=results.filter(r=>r.status==="fulfilled"&&r.value.ok).length;
 return {status:submitted===phones.size&&submitted>0&&!missing.size?"submitted":submitted?"partial":"failed",recipients:phones.size,submitted,missing_phone:missing.size};
 }catch(e){console.warn("Stakeholder notification unavailable",e.code||e.name);return {status:"failed",recipients:0,submitted:0};}
}
const notifyPriceChange=(change,db=pool,send=sendSmsAlertToPhone)=>notifyStakeholderChange({...change,kind:"price"},db,send);
const notifyRefundChange=(change,db=pool,send=sendSmsAlertToPhone)=>notifyStakeholderChange({...change,kind:"refund"},db,send);
module.exports={notifyPriceChange,notifyRefundChange,recordManagerRoleAlerts,recordManagerRefundAlerts,recordManagerStakeholderAlerts};
