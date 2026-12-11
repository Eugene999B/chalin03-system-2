"use strict";
const crypto=require("node:crypto");
const {pool}=require("../config/db");
const {normalizeGhanaPhone}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("./saleDiscountAuthorizationService");
async function notifyPriceChange({branchId,actorId,message,reference},db=pool,send=sendSmsAlertToPhone){
 const ref=reference||"price-"+crypto.randomUUID();
 try{
 const [rows]=await db.query(`SELECT DISTINCT u.id,u.full_name,u.role,u.is_active,u.phone,u.login_phone_normalized
 FROM users u LEFT JOIN user_branch_access a ON a.user_id=u.id AND a.branch_id=? AND a.can_access=1
 WHERE u.is_active=1 AND u.role IN ('admin','auditor') AND
 (u.can_access_all_branches=1 OR u.default_branch_id=? OR a.user_id IS NOT NULL OR LOWER(TRIM(u.full_name))=?)`,[branchId,branchId,BOSS_NAME]);
 const [bosses]=await db.query("SELECT id,full_name,role,is_active,phone,login_phone_normalized FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
 const boss=bosses[0];if(hasVerifiedBossIdentity(boss,bosses))rows.push(boss);
 const phones=new Map();for(const u of rows){const phone=normalizeGhanaPhone(u.login_phone_normalized||u.phone);if(phone)phones.set(phone,u.id);}
 const results=await Promise.allSettled([...phones.keys()].map(phone=>send({branchId,phone,message:"CHALIN03 PRICE ALERT: "+String(message).slice(0,420),smsType:"security_alert",sentBy:actorId,sourceReference:ref})));
 const submitted=results.filter(r=>r.status==="fulfilled"&&r.value.ok).length;
 return {status:submitted===phones.size&&submitted>0?"submitted":submitted?"partial":"failed",recipients:phones.size,submitted};
 }catch(e){console.warn("Price notification unavailable",e.code||e.name);return {status:"failed",recipients:0,submitted:0};}
}
module.exports={notifyPriceChange};
