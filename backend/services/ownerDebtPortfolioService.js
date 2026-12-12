"use strict";
const {pool}=require("../config/db");
const {normalizeGhanaPhone}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("./saleDiscountAuthorizationService");
const OWNER="Mr Charles Agyapong";
// Use the existing internal configuration registry rather than runtime DDL.
const key=(branchId,customerId)=>"owner_debt_site."+branchId+"."+customerId;
async function saveAssignment(branchId,customerId,enabled,actorId,seed=false){
 const prefix=seed?"INSERT IGNORE":"INSERT";
 const sql=prefix+" INTO group_configuration(setting_key,setting_group,setting_label,setting_description,value_type,value_text,is_sensitive,is_editable,updated_by) VALUES (?,'owner_debt_internal','Owner site assignment','Internal owner debt portfolio membership','boolean',?,1,0,?)"+(seed?"":" ON DUPLICATE KEY UPDATE value_text=VALUES(value_text),updated_by=VALUES(updated_by)");
 await pool.query(sql,[key(branchId,customerId),enabled?"1":"0",actorId||null]);
}
async function sites(branchId){
 if(!Number.isSafeInteger(Number(branchId))||Number(branchId)<1)throw Error("Invalid store");
 const [rows]=await pool.query(`SELECT c.id,c.name,c.phone,b.branch_code,a.value_text AS enabled
 FROM customers c JOIN branches b ON b.id=c.branch_id
 LEFT JOIN group_configuration a ON a.setting_key=CONCAT('owner_debt_site.',c.branch_id,'.',c.id)
 WHERE c.branch_id=? AND (a.value_text IS NOT NULL OR (b.branch_code='MAIN' AND UPPER(TRIM(c.name)) IN ('HARD SITE','MR ABASS','MASTER ABASS','ELDER SITE','ABASS SITE')))`,[branchId]);
 const seeds=rows.filter(r=>r.enabled==null&&String(r.branch_code).toUpperCase()==="MAIN"&&(
 (String(r.name).trim().toUpperCase()==="HARD SITE"&&normalizeGhanaPhone(r.phone)==="+233539360958")||
 (String(r.name).trim().toUpperCase()==="MR ABASS"&&normalizeGhanaPhone(r.phone)==="+233246150953")||
 (String(r.name).trim().toUpperCase()==="ELDER SITE"&&normalizeGhanaPhone(r.phone)==="+233541286262")||
 (String(r.name).trim().toUpperCase()==="ABASS SITE"&&normalizeGhanaPhone(r.phone)==="+233243223975")||
 (String(r.name).trim().toUpperCase()==="MASTER ABASS"&&Number(r.id)===574)));
 for(const r of seeds){if(seeds.filter(s=>String(s.name).trim().toUpperCase()===String(r.name).trim().toUpperCase()).length===1)await saveAssignment(branchId,r.id,true,null,true);}
 const [assigned]=await pool.query(`SELECT c.id,c.name FROM customers c JOIN group_configuration a ON a.setting_key=CONCAT('owner_debt_site.',c.branch_id,'.',c.id) WHERE c.branch_id=? AND a.value_text='1' ORDER BY c.name,c.id`,[branchId]);
 return assigned.map(r=>({id:Number(r.id),name:r.name,owner:OWNER}));
}
async function assign(branchId,customerId,enabled,actorId){
 const [rows]=await pool.query("SELECT id FROM customers WHERE branch_id=? AND id=?",[branchId,customerId]);
 if(!rows.length)return false;
 await saveAssignment(branchId,customerId,enabled,actorId);
 return true;
}
async function notifyOwnerPayment({branchId,debtId,amount,method,reference,actorId}){
 try{
 const assigned=await sites(branchId);
 const [rows]=await pool.query(`SELECT COALESCE(s.customer_id,d.customer_id) customer_id FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id WHERE d.id=? AND d.branch_id=?`,[debtId,branchId]);
 const site=assigned.find(x=>x.id===Number(rows[0]?.customer_id));if(!site)return;
 const [bosses]=await pool.query("SELECT id,full_name,role,is_active,phone,login_phone_normalized FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
 const boss=bosses[0];if(!hasVerifiedBossIdentity(boss,bosses))return;
 const phone=normalizeGhanaPhone(boss.login_phone_normalized||boss.phone);if(!phone)return;
 const [balance]=await pool.query(`SELECT COALESCE(SUM(d.balance),0) balance FROM debts d LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id WHERE d.branch_id=? AND COALESCE(s.customer_id,d.customer_id)=?`,[branchId,site.id]);
 return await sendSmsAlertToPhone({branchId,phone,message:"CHALIN03 OWNER DEBT: "+site.name+" paid GHS "+Number(amount).toFixed(2)+" ("+method+"). Site balance GHS "+Number(balance[0].balance).toFixed(2)+". Ref "+reference,smsType:"security_alert",sentBy:actorId,sourceReference:String(reference)});
 }catch(e){console.warn("Owner debt payment SMS unavailable",e.code||e.name);}
}
module.exports={OWNER,sites,assign,notifyOwnerPayment};
