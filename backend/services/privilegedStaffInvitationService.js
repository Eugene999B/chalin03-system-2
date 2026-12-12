"use strict";
const crypto=require("node:crypto"),bcrypt=require("bcryptjs");
const {pool}=require("../config/db");
const {SYSTEM_ADMIN_ID,isOriginalSystemAdministrator}=require("../security/systemAdminIdentity");
const {normalizeGhanaPhone,getSmsConfig}=require("./smsService");
const {sendSmsAlertToPhone}=require("./smsAlertService");
const {issueStaffInvitation,invitationUrl}=require("./staffAccountInvitation");
const {DELEGATED_CAPABILITIES,grantDelegatedAuthority}=require("./delegatedAdministrationService");
const {writeAuditEvent}=require("./auditTrailService");
const key=id=>"privileged_staff_invite."+id;
async function state(id,db=pool,lock=false){
 const [r]=await db.query("SELECT value_text,updated_by,updated_at FROM group_configuration WHERE setting_key=?"+(lock?" FOR UPDATE":""),[key(id)]);
 return r[0]||null;
}
async function setState(db,id,value,actor){
 await db.query("INSERT INTO group_configuration(setting_key,setting_group,setting_label,setting_description,value_type,value_text,is_sensitive,is_editable,updated_by) VALUES (?,'staff_invite_internal','Privileged onboarding state','Internal verified account setup','text',?,1,0,?) ON DUPLICATE KEY UPDATE value_text=VALUES(value_text),updated_by=VALUES(updated_by),updated_at=NOW()",[key(id),value,actor]);
}
async function prepareConfiguredAdmin(){
 const name=String(process.env.PREPARE_PRIVILEGED_ADMIN_NAME||"").trim(),username=String(process.env.PREPARE_PRIVILEGED_ADMIN_USERNAME||"").trim(),phone=normalizeGhanaPhone(process.env.PREPARE_PRIVILEGED_ADMIN_PHONE);
 if(!name&&!username&&!phone)return;
 if(!name||!phone||!/^[-a-z0-9_]{4,50}$/.test(username)||name.length>100)throw Error("Invalid configured pending administrator identity");
 const conn=await pool.getConnection();
 try{
 await conn.beginTransaction();
 const [original]=await conn.query("SELECT id,username,role,is_active FROM users WHERE id=? FOR UPDATE",[SYSTEM_ADMIN_ID]);
 if(!original[0]||!isOriginalSystemAdministrator(original[0])||!Number(original[0].is_active))throw Error("Protected administrator unavailable");
 const [existing]=await conn.query("SELECT id,username,login_phone_normalized FROM users WHERE username=? OR login_phone_normalized=? FOR UPDATE",[username,phone]);
 if(existing.length){
 if(existing.length!==1||existing[0].username!==username||existing[0].login_phone_normalized!==phone||!await state(existing[0].id,conn))throw Error("Configured identity conflicts with existing account");
 await conn.commit();return;
 }
 const [branches]=await conn.query("SELECT id FROM branches WHERE is_active=1 ORDER BY (branch_code='MAIN') DESC,id");
 if(!branches.length)throw Error("No active store");
 const passwordHash=await bcrypt.hash(crypto.randomBytes(48).toString("hex"),12);
 const [created]=await conn.query("INSERT INTO users(full_name,username,password_hash,role,default_branch_id,can_access_all_branches,phone,is_active,primary_workspace_code,category_assignment_status,category_assignment_reviewed_at,category_assignment_reviewed_by) VALUES (?,?,?,'admin',?,1,?,0,'spare_parts','assigned',NOW(),?)",[name,username,passwordHash,branches[0].id,phone,SYSTEM_ADMIN_ID]);
 for(const b of branches)await conn.query("INSERT INTO user_branch_access(user_id,branch_id,can_access) VALUES (?,?,1)",[created.insertId,b.id]);
 await setState(conn,created.insertId,"prepared",SYSTEM_ADMIN_ID);
 await writeAuditEvent({connection:conn,branchId:branches[0].id,userId:SYSTEM_ADMIN_ID,action:"PRIVILEGED_ACCOUNT_PREPARED",entityType:"user",entityId:String(created.insertId),outcome:"success",severity:"high",details:"Configured privileged account prepared disabled; no SMS sent."});
 await conn.commit();console.log("Privileged account prepared inactive.");
 }catch(e){await conn.rollback();throw e;}finally{conn.release();}
}
async function invite(req,id){
 const conn=await pool.getConnection();let user;
 try{
 await conn.beginTransaction();
 const [actor]=await conn.query("SELECT id,username,role,is_active FROM users WHERE id=?",[req.user.id]);
 if(!actor[0]||!isOriginalSystemAdministrator(actor[0])||!Number(actor[0].is_active))throw Object.assign(Error("Only the protected administrator may activate this account."),{statusCode:403});
 const [rows]=await conn.query("SELECT id,role,username,phone,login_phone_normalized,token_version,default_branch_id,is_active FROM users WHERE id=? FOR UPDATE",[id]);user=rows[0];
 const marker=await state(id,conn,true);
 if(!user||user.role!=="admin"||!marker||!["prepared","invited"].includes(marker.value_text))throw Object.assign(Error("No pending privileged invitation."),{statusCode:404});
 const [enrolled]=await conn.query("SELECT user_id FROM staff_passwordless_identities WHERE user_id=? LIMIT 1",[id]);if(enrolled.length)throw Object.assign(Error("Account is already verified."),{statusCode:409});
 if(marker.value_text==="invited"&&Date.now()-new Date(marker.updated_at).getTime()<60000)throw Object.assign(Error("Wait at least 60 seconds before resending."),{statusCode:429});
 const phone=normalizeGhanaPhone(user.login_phone_normalized||user.phone),config=getSmsConfig();
 if(!phone||!config.enabled||config.provider==="mock")throw Object.assign(Error("Verified SMS service unavailable."),{statusCode:503});
 // Keep the account inactive until the verified OTP/TOTP transaction completes. A fresh version invalidates old invitations and challenges.
 user.token_version=Number(user.token_version||0)+1;
 await conn.query("UPDATE users SET is_active=0,token_version=? WHERE id=?",[user.token_version,id]);
 await conn.query("UPDATE staff_passwordless_challenges SET consumed_at=UTC_TIMESTAMP() WHERE user_id=? AND consumed_at IS NULL",[id]);
 await setState(conn,id,"invited",req.user.id);
 await writeAuditEvent({req,connection:conn,branchId:user.default_branch_id,userId:req.user.id,action:"PRIVILEGED_ACCOUNT_INVITED",entityType:"user",entityId:String(id),outcome:"success",severity:"high",details:"Activation invitation issued; requires registered phone OTP and Authenticator."});
 await conn.commit();
 const token=issueStaffInvitation({id,phone,version:user.token_version});
 const link=invitationUrl(token,user.default_branch_id);
 const sent=await sendSmsAlertToPhone({branchId:user.default_branch_id,phone,message:"CHALIN03: Your Administrator account is ready for setup. Complete setup within 24 hours: "+link+" . Verify your phone and Authenticator. Never share codes.",logMessage:"Privileged account setup invitation [LINK REDACTED]",smsType:"security_alert",sentBy:req.user.id,sourceReference:"privileged-invite-"+id+"-"+user.token_version});
 return {status:sent.status,accepted:sent.ok};
 }catch(e){await conn.rollback().catch(()=>{});throw e;}finally{conn.release();}
}
async function completeIfPending(db,id){
 const marker=await state(id,db,true);
 if(!marker||marker.value_text==="enrolled")return;
 if(marker.value_text!=="invited")throw Error("Privileged invitation not activated");
 const [rows]=await db.query("SELECT id,role,primary_workspace_code FROM users WHERE id=?",[id]);
 if(rows[0]?.role!=="admin")throw Error("Privileged invitation identity changed");
 await grantDelegatedAuthority({connection:db,targetUser:rows[0],actorUserId:marker.updated_by,capabilities:Object.fromEntries(DELEGATED_CAPABILITIES.map(c=>[c.code,true])),reason:"Verified privileged administrator onboarding"});
 await db.query("UPDATE users SET is_active=1 WHERE id=?",[id]);
 await setState(db,id,"enrolled",marker.updated_by);
}
module.exports={prepareConfiguredAdmin,state,invite,completeIfPending};
