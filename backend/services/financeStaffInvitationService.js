"use strict";
const crypto=require("node:crypto"),bcrypt=require("bcryptjs");
const {pool}=require("../config/db");
const {SYSTEM_ADMIN_ID,isOriginalSystemAdministrator}=require("../security/systemAdminIdentity");
const {normalizeGhanaPhone,getSmsConfig}=require("./smsService");
const {issueStaffInvitation,invitationUrl}=require("./staffAccountInvitation");
const {sendSetupInvitation}=require("./staffInvitationSmsService");
const {roleTemplate,publicEquipmentRoleTemplates}=require("../security/equipmentBusinessRoleTemplates");
const {revokeUserSessions}=require("./categoryIsolationService");
const {writeAuditEvent}=require("./auditTrailService");
const key=id=>"finance_staff_invite."+id;
const fail=(statusCode,message)=>Object.assign(Error(message),{statusCode});
const roles=()=>publicEquipmentRoleTemplates().filter(r=>r.division==="finance");
const isFinanceAdmin=u=>isOriginalSystemAdministrator(u)||(u?.role==="manager"&&u.primary_workspace_code==="equipment_hire"&&u.workspace_code==="equipment_hire"&&u.workspace_role==="finance_admin");
const permittedRole=(actor,role)=>roles().some(r=>r.code===role)&&(role!=="finance_admin"||isOriginalSystemAdministrator(actor));
async function state(id,db=pool,lock=false){
 const [r]=await db.query("SELECT value_text,updated_by,updated_at FROM group_configuration WHERE setting_key=?"+(lock?" FOR UPDATE":""),[key(id)]);
 return r[0]||null;
}
async function setState(db,id,value,actor){
 await db.query("INSERT INTO group_configuration(setting_key,setting_group,setting_label,setting_description,value_type,value_text,is_sensitive,is_editable,updated_by) VALUES (?,'staff_invite_internal','Installment onboarding state','Internal verified account setup','text',?,1,0,?) ON DUPLICATE KEY UPDATE value_text=VALUES(value_text),updated_by=VALUES(updated_by),updated_at=NOW()",[key(id),value,actor]);
}
async function tx(work){const c=await pool.getConnection();try{await c.beginTransaction();const value=await work(c);await c.commit();return value;}catch(e){await c.rollback();throw e;}finally{c.release();}}
const scopedSql="SELECT u.id,u.full_name,u.username,u.phone,u.login_phone_normalized,u.role,u.is_active,u.token_version,u.primary_workspace_code,a.access_role AS workspace_role FROM users u JOIN user_business_access a ON a.user_id=u.id AND a.can_access=1 JOIN business_units b ON b.id=a.business_unit_id AND b.code='equipment_hire' WHERE u.primary_workspace_code='equipment_hire' AND a.access_role IN ('finance_admin','finance_manager','credit_officer','collections_officer','finance_accountant','finance_auditor') AND NOT EXISTS (SELECT 1 FROM user_business_access x WHERE x.user_id=u.id AND x.can_access=1 AND x.business_unit_id<>a.business_unit_id)";
async function scopedUser(db,id,lock=false){const [r]=await db.query(scopedSql+" AND u.id=?"+(lock?" FOR UPDATE":""),[id]);return r[0];}
function canManageTarget(actor,user){return user&&Number(user.id)!==Number(actor.id)&&permittedRole(actor,user.workspace_role);}
async function prepare(actor,input,{configured=false}={}){
 if(!isFinanceAdmin(actor))throw fail(403,"Installment administrator required.");
 const name=String(input.full_name||"").trim(),username=String(input.username||"").trim().toLowerCase(),phone=normalizeGhanaPhone(input.phone),role=String(input.workspace_role||"");
 if(!name||name.length>100||!/^[-a-z0-9_]{4,50}$/.test(username)||!phone||!permittedRole(actor,role))throw fail(400,"Enter a name, unique username, valid Ghana phone and permitted Finance role.");
 return tx(async db=>{
  const [existing]=await db.query("SELECT id,username,login_phone_normalized FROM users WHERE username=? OR login_phone_normalized=? FOR UPDATE",[username,phone]);
  if(existing.length){
   const u=existing.length===1&&await scopedUser(db,existing[0].id);
   if(configured&&u&&u.username===username&&u.login_phone_normalized===phone&&u.full_name===name&&u.workspace_role===role&&await state(u.id,db))return {id:u.id,existing:true};
   throw fail(409,"Username or phone already belongs to an existing account. No changes made.");
  }
  const [units]=await db.query("SELECT id FROM business_units WHERE code='equipment_hire' AND is_enabled=1 LIMIT 1");
  if(!units.length)throw fail(503,"Equipment workspace unavailable.");
  const hash=await bcrypt.hash(crypto.randomBytes(48).toString("hex"),12);
  const [r]=await db.query("INSERT INTO users(full_name,username,password_hash,role,phone,default_branch_id,can_access_all_branches,is_active,must_change_password,primary_workspace_code,category_assignment_status,category_assignment_reviewed_at,category_assignment_reviewed_by,created_by) VALUES (?,?,?,?,?,NULL,0,0,0,'equipment_hire','assigned',NOW(),?,?)",[name,username,hash,roleTemplate(role).global_role,phone,actor.id,actor.id]);
  await db.query("INSERT INTO user_business_access(user_id,business_unit_id,access_role,can_access,is_default,created_by) VALUES (?,?,?,1,0,?)",[r.insertId,units[0].id,role,actor.id]);
  await setState(db,r.insertId,"prepared",actor.id);
  await writeAuditEvent({connection:db,userId:actor.id,action:"FINANCE_STAFF_PREPARED",entityType:"user",entityId:String(r.insertId),workspaceCode:"equipment_hire",details:"Prepared inactive installment-only staff account."});
  return {id:r.insertId,existing:false};
 });
}
async function prepareConfiguredFinanceAdmin(){
 const full_name=process.env.PREPARE_FINANCE_ADMIN_FULL_NAME,username=process.env.PREPARE_FINANCE_ADMIN_USERNAME,phone=process.env.PREPARE_FINANCE_ADMIN_PHONE;
 if(!full_name&&!username&&!phone)return;
 const [r]=await pool.query("SELECT id,username,role,is_active FROM users WHERE id=?",[SYSTEM_ADMIN_ID]);
 if(!r[0]||!Number(r[0].is_active)||!isOriginalSystemAdministrator(r[0]))throw Error("Protected administrator unavailable");
 await prepare(r[0],{full_name,username,phone,workspace_role:"finance_admin"},{configured:true});
 console.log("Finance administrator prepared inactive or already enrolled.");
}
async function directory(actor){
 const [rows]=await pool.query(scopedSql+" ORDER BY u.full_name,u.id");
 return Promise.all(rows.map(async u=>{
  const marker=await state(u.id);
  const [r]=await pool.query("SELECT user_id FROM staff_passwordless_identities WHERE user_id=? LIMIT 1",[u.id]);
  const {token_version,login_phone_normalized,...safe}=u;
  return {...safe,verified:!!r.length,onboarding:marker?.value_text||(r.length?"enrolled":"legacy"),can_manage:canManageTarget(actor,u)};
 }));
}
async function invite(actor,id){
 let data=await tx(async db=>{
  const u=await scopedUser(db,id,true);if(!canManageTarget(actor,u))throw fail(403,"Account outside your installment administration scope.");
  const [r]=await db.query("SELECT user_id FROM staff_passwordless_identities WHERE user_id=? LIMIT 1",[id]);if(r.length)throw fail(409,"Account already verified.");
  const marker=await state(id,db,true);
  if(marker?.value_text==="invited"&&Date.now()-new Date(marker.updated_at).getTime()<60000)throw fail(429,"Wait 60 seconds before resending.");
  if(!marker&&!Number(u.is_active))throw fail(409,"Disabled legacy account requires a security review.");
  const phone=normalizeGhanaPhone(u.login_phone_normalized||u.phone),config=getSmsConfig();
  if(!phone||!config.enabled||config.provider==="mock")throw fail(503,"Live SMS service or verified phone unavailable.");
  const [branches]=await db.query("SELECT id FROM branches WHERE is_active=1 ORDER BY (branch_code='MAIN') DESC,id LIMIT 1");
  if(!branches.length)throw fail(503,"SMS logging store unavailable.");
  await revokeUserSessions(db,id,"Installment setup invitation");
  await db.query("UPDATE users SET is_active=0 WHERE id=?",[id]);
  await db.query("UPDATE staff_passwordless_challenges SET consumed_at=UTC_TIMESTAMP() WHERE user_id=? AND consumed_at IS NULL",[id]);
  await setState(db,id,"invited",actor.id);
  await writeAuditEvent({connection:db,userId:actor.id,action:"FINANCE_STAFF_INVITED",entityType:"user",entityId:String(id),workspaceCode:"equipment_hire",details:"Private setup invitation issued; phone verification and Authenticator required."});
  return {phone,branchId:branches[0].id,version:Number(u.token_version||0)+1,privileged:u.workspace_role==="finance_admin"};
 });
 const link=invitationUrl(issueStaffInvitation({id,phone:data.phone,version:data.version}),null,"equipment_hire");
 return sendSetupInvitation({...data,link,sentBy:actor.id,sourceReference:"finance-invite-"+id+"-"+data.version});
}
async function completeIfPending(db,id){
 const marker=await state(id,db,true);if(!marker||marker.value_text==="enrolled")return;
 if(marker.value_text!=="invited"||!await scopedUser(db,id,true))throw Error("Installment invitation no longer valid");
 await db.query("UPDATE users SET is_active=1 WHERE id=?",[id]);
 await setState(db,id,"enrolled",marker.updated_by);
}
async function update(actor,id,input){
 return tx(async db=>{
  const u=await scopedUser(db,id,true);if(!canManageTarget(actor,u))throw fail(403,"Account outside your installment administration scope.");
  if(input.workspace_role!==undefined){
   const role=String(input.workspace_role);if(!permittedRole(actor,role))throw fail(403,"Role not permitted.");
   await db.query("UPDATE user_business_access a JOIN business_units b ON b.id=a.business_unit_id SET a.access_role=? WHERE a.user_id=? AND b.code='equipment_hire'",[role,id]);
   await db.query("UPDATE users SET role=? WHERE id=?",[roleTemplate(role).global_role,id]);
  }
  if(input.is_active!==undefined){
   if(typeof input.is_active!=="boolean")throw fail(400,"Invalid status.");
   if(input.is_active){const [r]=await db.query("SELECT user_id FROM staff_passwordless_identities WHERE user_id=?",[id]);if(!r.length)throw fail(409,"Send the setup link first.");}
   await db.query("UPDATE users SET is_active=? WHERE id=?",[input.is_active,id]);
   if(!input.is_active){const marker=await state(id,db,true);if(marker?.value_text==="invited")await setState(db,id,"prepared",actor.id);}
  }
  await revokeUserSessions(db,id,"Installment staff access changed");
  await db.query("UPDATE staff_passwordless_challenges SET consumed_at=UTC_TIMESTAMP() WHERE user_id=? AND consumed_at IS NULL",[id]);
  await writeAuditEvent({connection:db,userId:actor.id,action:"FINANCE_STAFF_ACCESS_CHANGED",entityType:"user",entityId:String(id),workspaceCode:"equipment_hire",details:"Scoped role or access status changed; prior sessions revoked."});
  return {status:"success"};
 });
}
module.exports={isFinanceAdmin,permittedRole,roles,prepare,prepareConfiguredFinanceAdmin,state,completeIfPending,directory,invite,update};
