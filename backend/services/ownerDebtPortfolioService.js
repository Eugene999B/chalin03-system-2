"use strict";
const {pool}=require("../config/db");
const {normalizeGhanaPhone}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("./saleDiscountAuthorizationService");
const OWNER="Mr Charles Agyapong";
let ready;
async function ensureStorage(){
 if(!ready)ready=pool.query(`CREATE TABLE IF NOT EXISTS owner_debt_sites (
 branch_id INT NOT NULL, customer_id INT NOT NULL, enabled TINYINT NOT NULL DEFAULT 1,
 assigned_by INT NULL, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 PRIMARY KEY(branch_id,customer_id)) ENGINE=InnoDB`).catch(e=>{ready=null;throw e;});
 await ready;
}
async function sites(branchId){
 await ensureStorage();
 // Only seed exact user-confirmed identities in the MAIN store; no fuzzy matching.
 const [rows]=await pool.query(`SELECT c.id,c.name,c.phone,b.branch_code,a.enabled
 FROM customers c JOIN branches b ON b.id=c.branch_id
 LEFT JOIN owner_debt_sites a ON a.customer_id=c.id AND a.branch_id=c.branch_id
 WHERE c.branch_id=? AND (a.enabled IS NOT NULL OR (b.branch_code='MAIN' AND UPPER(TRIM(c.name)) IN ('HARD SITE','MR ABASS','MASTER ABASS')))`,[branchId]);
 const seeds=rows.filter(r=>r.enabled==null&&String(r.branch_code).toUpperCase()==="MAIN"&&(
 (String(r.name).trim().toUpperCase()==="HARD SITE"&&normalizeGhanaPhone(r.phone)==="233539360958")||
 (String(r.name).trim().toUpperCase()==="MR ABASS"&&normalizeGhanaPhone(r.phone)==="233246150953")||
 (String(r.name).trim().toUpperCase()==="MASTER ABASS"&&Number(r.id)===574)));
 for(const r of seeds){if(seeds.filter(s=>String(s.name).trim().toUpperCase()===String(r.name).trim().toUpperCase()).length===1){
 await pool.query("INSERT IGNORE INTO owner_debt_sites(branch_id,customer_id,enabled) VALUES(?,?,1)",[branchId,r.id]);}}
 const [assigned]=await pool.query(`SELECT c.id,c.name FROM owner_debt_sites a JOIN customers c
 ON c.id=a.customer_id AND c.branch_id=a.branch_id WHERE a.branch_id=? AND a.enabled=1 ORDER BY c.name,c.id`,[branchId]);
 return assigned.map(r=>({id:Number(r.id),name:r.name,owner:OWNER}));
}
async function assign(branchId,customerId,enabled,actorId){
 await ensureStorage();
 const [rows]=await pool.query("SELECT id FROM customers WHERE branch_id=? AND id=?",[branchId,customerId]);
 if(!rows.length)return false;
 await pool.query("INSERT INTO owner_debt_sites(branch_id,customer_id,enabled,assigned_by) VALUES(?,?,?,?) ON DUPLICATE KEY UPDATE enabled=VALUES(enabled),assigned_by=VALUES(assigned_by)",[branchId,customerId,enabled?1:0,actorId]);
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
