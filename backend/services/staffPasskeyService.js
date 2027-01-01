const {notifyStaffAccount}=require("./staffAccountNoticeService");
"use strict";
const crypto=require("node:crypto");
const webauthn=require("@simplewebauthn/server");
const {pool}=require("../config/db");
const {requireAuth}=require("../middleware/authMiddleware");
const {verifyStaffProtectedAction}=require("./staffProtectedActionService");
const {liveRotationRow}=require("./staffAuthenticatorLifecycle");
const {writeAuditEvent}=require("./auditTrailService");
const {digestChallenge}=require("./staffPasswordlessCrypto");
const {issueStaffSession}=require("./staffCookieSession");
const {tableExists}=require("./passkeySchemaService");
const ORIGINS=new Set(["https://work.chalin03.com","https://staff.chalin03.com"]);
const REGISTER="staff_v2_register",LOGIN="staff_v2_login",DISCOVER="staff_v2_discover";
const {verifyStaffTurnstile}=require("./staffTurnstile");
function relyingParty(origin){
 if(!ORIGINS.has(origin))return null;
 return {origin,rpID:new URL(origin).hostname};
}
// HMAC domain separation isolates the new credentials from retired credentials,
// the other staff origin, and all credentials issued before an account reset.
function userHandle(userId,version,rpID,env=process.env){
 return Buffer.from(digestChallenge("staff-passkey-v2:"+rpID+":"+userId+":"+Number(version||0),env),"hex").toString("base64url");
}
function discoverableHandleMatches(response,key,u,rp){
 return typeof response?.response?.userHandle==="string" &&
  response.response.userHandle===key.webauthn_user_id &&
  key.webauthn_user_id===userHandle(u.id,u.token_version,rp.rpID);
}
async function discoverableOptions(rp){
 return webauthn.generateAuthenticationOptions({rpID:rp.rpID,userVerification:"required",timeout:120000});
}
async function verifyPasskeyAssertion({response,challenge,rp,credential}){
 return webauthn.verifyAuthenticationResponse({response,expectedChallenge:challenge,expectedOrigin:rp.origin,expectedRPID:rp.rpID,credential,requireUserVerification:true});
}
function contextOf(row){return typeof row.context_json==="string"?JSON.parse(row.context_json):row.context_json;}
function fault(code,message,status=403){return Object.assign(new Error(message),{safeCode:code,statusCode:status});}
function validId(id){return typeof id==="string"&&/^[A-Za-z0-9_-]{1,512}$/.test(id);}
async function ready(db=pool){return await tableExists(db,"user_passkeys")&&await tableExists(db,"passkey_challenges");}
async function transaction(fn){
 const db=await pool.getConnection();
 try{await db.beginTransaction();const value=await fn(db);await db.commit();return value;}
 catch(e){await db.rollback();throw e;}finally{db.release();}
}
async function account(db,id){
 const [rows]=await db.query("SELECT id,username,full_name,is_active,is_login_locked,token_version FROM users WHERE id=? FOR UPDATE",[id]);
 const u=rows[0];
 if(!u||!Number(u.is_active)||Number(u.is_login_locked))throw fault("ACCOUNT_UNAVAILABLE","This account cannot use passkeys.");
 const [enrolled]=await db.query("SELECT user_id FROM staff_passwordless_identities WHERE user_id=? FOR UPDATE",[id]);
 if(!enrolled.length)throw fault("AUTHENTICATOR_REQUIRED","Set up your Authenticator before adding a passkey.");
 return u;
}
async function keys(db,id,handle){
 const [rows]=await db.query("SELECT id,credential_id,display_name,device_type,backed_up,created_at,last_used_at FROM user_passkeys WHERE user_id=? AND BINARY webauthn_user_id=BINARY ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 10",[id,handle]);
 return rows;
}
function accountPortalHandles(u){
 return [...ORIGINS].map(origin=>({origin,handle:userHandle(u.id,u.token_version,new URL(origin).hostname)}));
}
async function accountPortalKeys(db,u){
 const portals=accountPortalHandles(u);
 const [rows]=await db.query("SELECT id,webauthn_user_id,display_name,device_type,backed_up,created_at,last_used_at FROM user_passkeys WHERE user_id=? AND (BINARY webauthn_user_id=BINARY ? OR BINARY webauthn_user_id=BINARY ?) AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 20",[u.id,...portals.map(p=>p.handle)]);
 return rows.map(({webauthn_user_id,...key})=>({...key,portal:portals.find(p=>p.handle===webauthn_user_id)?.origin}));
}
async function newGrant(db,purpose,id,challenge,context){
 const [counts]=await db.query("SELECT COUNT(*) AS n FROM passkey_challenges WHERE user_id=? AND purpose=? AND created_at>=DATE_SUB(UTC_TIMESTAMP(),INTERVAL 10 MINUTE)",[id,purpose]);
 if(Number(counts[0]?.n)>=12)throw fault("RATE_LIMITED","Too many passkey attempts. Try again in ten minutes.",429);
 const key=crypto.randomUUID();
 await db.query("INSERT INTO passkey_challenges(id,purpose,user_id,challenge,context_json,expires_at) VALUES(?,?,?,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 3 MINUTE))",[key,purpose,id,challenge,JSON.stringify(context)]);
 return key;
}
async function takeGrant(id,purpose,rp){
 if(typeof id!=="string"||!/^[a-f0-9-]{36}$/.test(id))throw fault("PASSKEY_EXPIRED","Start a new passkey verification.",410);
 // Consume the challenge before signature verification, including failed attempts.
 return transaction(async db=>{
  const [rows]=await db.query("SELECT * FROM passkey_challenges WHERE id=? AND purpose=? AND used_at IS NULL AND expires_at>UTC_TIMESTAMP() FOR UPDATE",[id,purpose]);
  const row=rows[0];if(!row)throw fault("PASSKEY_EXPIRED","Start a new passkey verification.",410);
  const ctx=contextOf(row);
  if(ctx.origin!==rp.origin)throw fault("PASSKEY_ORIGIN_INVALID","Use the original sign-in site.");
  await db.query("UPDATE passkey_challenges SET used_at=UTC_TIMESTAMP() WHERE id=?",[id]);
  return {...row,ctx};
 });
}
async function record(db,req,userId,action,details){
 const id=await writeAuditEvent({connection:db,req,userId,action,entityType:"user",entityId:userId,severity:"warning",outcome:"success",details});
 if(!id)throw Error("Required security audit unavailable");
}
function mountStaffPasskeys(router,{challengeRow,digest,sessionFor,tooManyCodeFailures}){
 const wrap=fn=>(req,res)=>Promise.resolve().then(async()=>{
  res.set("Cache-Control","no-store");
  const rp=relyingParty(req.headers.origin);
  if(!rp)throw fault("PASSKEY_ORIGIN_INVALID","Passkeys are available only on the official staff websites.");
  if(!await ready())throw fault("PASSKEY_UNAVAILABLE","Passkeys are not available yet. Continue using Authenticator.",503);
  return fn(req,res,rp);
 }).catch(e=>{
  if(!e.safeCode)console.error("Staff passkey:",String(e.code||e.name||"error").slice(0,80));
  res.status(e.statusCode||503).json({status:"error",code:e.safeCode||"PASSKEY_UNAVAILABLE",message:e.safeCode?e.message:"Passkey verification could not be completed. Use Authenticator or try again."});
 });
 router.post("/passkeys/status",requireAuth,wrap(async(req,res,rp)=>{
  const result=await transaction(async db=>{
   const u=await account(db,req.user.id);
   return accountPortalKeys(db,u);
  });
  res.json({status:"success",credentials:result,current_portal:rp.origin});
 }));
 router.post("/passkeys/register/options",requireAuth,wrap(async(req,res,rp)=>{
  const checked=await verifyStaffProtectedAction({userId:req.user.id,code:req.body?.authenticator_code});
  if(!checked.ok)throw fault(checked.code,checked.message,checked.status);
  const result=await transaction(async db=>{
   const u=await account(db,req.user.id);
   if(!await liveRotationRow(db,req.user))throw fault("SESSION_CHANGED","Sign in again before adding a passkey.");
   const handle=userHandle(u.id,u.token_version,rp.rpID),existing=await keys(db,u.id,handle);
   if(existing.length>=10)throw fault("PASSKEY_LIMIT","Remove an old passkey before adding another.",409);
   const options=await webauthn.generateRegistrationOptions({rpName:"CHALIN03",rpID:rp.rpID,userID:Buffer.from(handle,"base64url"),userName:u.username,userDisplayName:u.full_name||u.username,attestationType:"none",timeout:120000,excludeCredentials:existing.map(k=>({id:k.credential_id})),authenticatorSelection:{authenticatorAttachment:"platform",residentKey:"required",userVerification:"required"}});
   const grant=await newGrant(db,REGISTER,u.id,options.challenge,{origin:rp.origin,session:req.user.session_id,version:Number(u.token_version||0),handle});
   return {options,grant};
  });
  res.json({status:"success",...result});
 }));
 router.post("/passkeys/register/verify",requireAuth,wrap(async(req,res,rp)=>{
  const grant=await takeGrant(req.body?.grant,REGISTER,rp);
  if(Number(grant.user_id)!==Number(req.user.id)||grant.ctx.session!==req.user.session_id||Number(grant.ctx.version)!==Number(req.user.token_version||0))throw fault("SESSION_CHANGED","Sign in again before adding a passkey.");
  let verification;
  try{verification=await webauthn.verifyRegistrationResponse({response:req.body?.response,expectedChallenge:grant.challenge,expectedOrigin:rp.origin,expectedRPID:rp.rpID,requireUserVerification:true});}catch{throw fault("PASSKEY_INVALID","The device did not confirm passkey registration. Try again.");}
  if(!verification.verified||!verification.registrationInfo)throw fault("PASSKEY_INVALID","The device did not confirm passkey registration.");
  const info=verification.registrationInfo,cred=info.credential;
  if(!validId(cred.id))throw fault("PASSKEY_INVALID","This passkey credential is unsupported.");
  await transaction(async db=>{
   const u=await account(db,req.user.id);
   if(!await liveRotationRow(db,req.user)||grant.ctx.handle!==userHandle(u.id,u.token_version,rp.rpID))throw fault("SESSION_CHANGED","Account security changed. Start again.");
   if((await keys(db,u.id,grant.ctx.handle)).length>=10)throw fault("PASSKEY_LIMIT","Remove an old passkey first.",409);
   const label=String(req.body?.label||"My device").trim().slice(0,80)||"My device";
   await db.query("INSERT INTO user_passkeys(user_id,webauthn_user_id,credential_id,public_key,counter,device_type,backed_up,transports,display_name) VALUES(?,?,?,?,?,?,?,?,?)",[u.id,grant.ctx.handle,cred.id,Buffer.from(cred.publicKey),cred.counter,info.credentialDeviceType,info.credentialBackedUp?1:0,JSON.stringify(cred.transports||[]),label]);
   await record(db,req,u.id,"STAFF_PASSKEY_ENROLLED","A new staff passkey was registered after fresh Authenticator confirmation.");
  });
  const notice=await notifyStaffAccount({userId:req.user.id,event:"passkey_added",actorId:req.user.id,branchId:req.user.branch_id});
  res.json({status:"success",account_sms_status:notice.status,message:"Passkey added.",synced:info.credentialDeviceType==="multiDevice"});
 }));
 // Anonymous discovery: no account lookup, phone number or Authenticator code.
 // The enclosing passwordless router is protected by the existing loginLimiter.
 router.post("/passkeys/discover/options",wrap(async(req,res,rp)=>{
  const workspace=req.body?.workspace_code,rawBranch=req.body?.branch_id;
  const branch=rawBranch==null?null:Number(rawBranch);
  if(!["spare_parts","mining","equipment_hire"].includes(workspace)||
   (workspace==="spare_parts"?(!Number.isSafeInteger(branch)||branch<=0):branch!==null))
   throw fault("WORKSPACE_REQUIRED","Choose your business and store.",400);
  const human=await verifyStaffTurnstile(req.body?.turnstile_token);
  if(!human.ok)throw fault("SECURITY_CHALLENGE_REQUIRED","Complete the security check and try again.",human.unavailable?503:403);
  const options=await discoverableOptions(rp),grant=crypto.randomUUID();
  await pool.query("INSERT INTO passkey_challenges(id,purpose,user_id,challenge,context_json,expires_at) VALUES(?,?,NULL,?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 3 MINUTE))",[grant,DISCOVER,options.challenge,JSON.stringify({origin:rp.origin,workspace,branch})]);
  return res.json({status:"success",options,grant});
 }));
 router.post("/passkeys/discover/verify",wrap(async(req,res,rp)=>{
  const grant=await takeGrant(req.body?.grant,DISCOVER,rp);
  const response=req.body?.response;
  const invalid=()=>fault("PASSKEY_INVALID","Passkey sign-in could not be completed. Try again or use Authenticator.");
  if(grant.user_id!==null||!validId(response?.id)||!validId(response?.response?.userHandle))throw invalid();
  let verified;
  try{
   verified=await transaction(async db=>{
    // Read the ID before locking the account to keep the existing account->credential lock order.
    const [found]=await db.query("SELECT user_id FROM user_passkeys WHERE credential_id=? AND BINARY credential_id=BINARY ? AND revoked_at IS NULL",[response.id,response.id]);
    if(found.length!==1)throw invalid();
    const u=await account(db,found[0].user_id);
    if(await tooManyCodeFailures(u.id,db))throw invalid();
    const [rows]=await db.query("SELECT id,credential_id,webauthn_user_id,public_key,counter FROM user_passkeys WHERE user_id=? AND BINARY credential_id=BINARY ? AND revoked_at IS NULL FOR UPDATE",[u.id,response.id]);
    const key=rows[0];
    if(rows.length!==1||!discoverableHandleMatches(response,key,u,rp))throw invalid();
    const check=await verifyPasskeyAssertion({response,challenge:grant.challenge,rp,credential:{id:key.credential_id,publicKey:new Uint8Array(key.public_key),counter:Number(key.counter)}});
    if(!check.verified)throw invalid();
    await db.query("UPDATE user_passkeys SET counter=?,last_used_at=UTC_TIMESTAMP(),device_type=?,backed_up=? WHERE id=?",[check.authenticationInfo.newCounter,check.authenticationInfo.credentialDeviceType,check.authenticationInfo.credentialBackedUp?1:0,key.id]);
    return {id:u.id,version:Number(u.token_version||0),keyId:key.id,handle:key.webauthn_user_id};
   });
  }catch(e){if(!e.safeCode&&e.code)console.error("Discoverable passkey verification:",String(e.code).slice(0,80));throw invalid();}
  // sessionFor independently authorizes the selected business and branch;
  // createSession repeats the account generation and credential revocation checks.
  let data;
  try{data=await sessionFor(req,verified.id,grant.ctx.workspace,grant.ctx.branch,verified.version,{method:"passkey",credentialId:verified.keyId,handle:verified.handle});}
  catch(e){throw invalid();}
  return res.json(issueStaffSession(req,res,data));
 }));
 router.post("/passkeys/login/options",wrap(async(req,res,rp)=>{
  const token=String(req.body?.challenge||"");if(token.length<40||token.length>100)throw fault("PASSKEY_EXPIRED","Start sign-in again.",410);
  const result=await transaction(async db=>{
   const row=await challengeRow(db,token,["totp_login"]);
   if(!row)throw fault("PASSKEY_EXPIRED","Start sign-in again.",410);
   const u=await account(db,row.user_id);
   if(await tooManyCodeFailures(u.id,db))throw fault("RATE_LIMITED","Too many recent attempts. Try again later.",429);
   const handle=userHandle(u.id,u.token_version,rp.rpID),existing=await keys(db,u.id,handle);
   if(!existing.length)throw fault("PASSKEY_NOT_REGISTERED","No passkey registered here. Use Authenticator.");
   const options=await webauthn.generateAuthenticationOptions({rpID:rp.rpID,userVerification:"required",timeout:120000,allowCredentials:existing.map(k=>({id:k.credential_id}))});
   const grant=await newGrant(db,LOGIN,u.id,options.challenge,{origin:rp.origin,version:Number(u.token_version||0),handle,loginDigest:digest(token)});
   return {options,grant};
  });
  res.json({status:"success",...result});
 }));
 router.post("/passkeys/login/verify",wrap(async(req,res,rp)=>{
  const token=String(req.body?.challenge||"");if(token.length<40||token.length>100)throw fault("PASSKEY_EXPIRED","Start sign-in again.",410);
  const grant=await takeGrant(req.body?.grant,LOGIN,rp);
  if(grant.ctx.loginDigest!==digest(token))throw fault("PASSKEY_INVALID","This passkey does not match the sign-in request.");
  const response=req.body?.response;
  if(!validId(response?.id))throw fault("PASSKEY_INVALID","Passkey verification failed.");
  const verified=await transaction(async db=>{
   const row=await challengeRow(db,token,["totp_login"]);
   if(!row||Number(row.user_id)!==Number(grant.user_id))throw fault("PASSKEY_EXPIRED","Start sign-in again.",410);
   const u=await account(db,row.user_id);
   if(grant.ctx.handle!==userHandle(u.id,u.token_version,rp.rpID)||Number(grant.ctx.version)!==Number(u.token_version||0))throw fault("SESSION_CHANGED","Account security changed. Start again.");
   if(await tooManyCodeFailures(u.id,db))throw fault("RATE_LIMITED","Too many recent attempts. Try again later.",429);
   const [rows]=await db.query("SELECT id,credential_id,public_key,counter FROM user_passkeys WHERE user_id=? AND BINARY webauthn_user_id=BINARY ? AND BINARY credential_id=BINARY ? AND revoked_at IS NULL FOR UPDATE",[u.id,grant.ctx.handle,response.id]);
   const key=rows[0];if(!key||response.response?.userHandle&&response.response.userHandle!==grant.ctx.handle)throw fault("PASSKEY_INVALID","Passkey verification failed.");
   let check;
   try{check=await verifyPasskeyAssertion({response,challenge:grant.challenge,rp,credential:{id:key.credential_id,publicKey:new Uint8Array(key.public_key),counter:Number(key.counter)}});}catch{throw fault("PASSKEY_INVALID","Passkey verification failed. Use Authenticator or try again.");}
   if(!check.verified)throw fault("PASSKEY_INVALID","Passkey verification failed.");
   await db.query("UPDATE user_passkeys SET counter=?,last_used_at=UTC_TIMESTAMP(),device_type=?,backed_up=? WHERE id=?",[check.authenticationInfo.newCounter,check.authenticationInfo.credentialDeviceType,check.authenticationInfo.credentialBackedUp?1:0,key.id]);
   await db.query("UPDATE staff_passwordless_challenges SET consumed_at=UTC_TIMESTAMP() WHERE token_digest=?",[row.token_digest]);
   return {id:u.id,version:Number(u.token_version||0),workspace:row.workspace_code,branch:row.branch_id,keyId:key.id,handle:grant.ctx.handle};
  });
  const data=await sessionFor(req,verified.id,verified.workspace,verified.branch,verified.version,{method:"passkey",credentialId:verified.keyId,handle:verified.handle});
  return res.json(issueStaffSession(req,res,data));
 }));
 router.post("/passkeys/revoke",requireAuth,wrap(async(req,res,rp)=>{
  const keyId=Number(req.body?.id);if(!Number.isSafeInteger(keyId)||keyId<=0)throw fault("PASSKEY_NOT_FOUND","Select a valid passkey.",400);
  const checked=await verifyStaffProtectedAction({userId:req.user.id,code:req.body?.authenticator_code});
  if(!checked.ok)throw fault(checked.code,checked.message,checked.status);
  await transaction(async db=>{
   const u=await account(db,req.user.id);
   if(!await liveRotationRow(db,req.user))throw fault("SESSION_CHANGED","Sign in again to manage passkeys.");
   const handles=accountPortalHandles(u).map(p=>p.handle);
   const [r]=await db.query("UPDATE user_passkeys SET revoked_at=UTC_TIMESTAMP() WHERE id=? AND user_id=? AND (BINARY webauthn_user_id=BINARY ? OR BINARY webauthn_user_id=BINARY ?) AND revoked_at IS NULL",[keyId,u.id,...handles]);
   if(Number(r.affectedRows)!==1)throw fault("PASSKEY_NOT_FOUND","Passkey is already removed.",404);
   await db.query("UPDATE passkey_challenges SET used_at=UTC_TIMESTAMP() WHERE user_id=? AND purpose IN (?,?) AND used_at IS NULL",[u.id,REGISTER,LOGIN]);
   await db.query("UPDATE auth_sessions SET revoked_at=UTC_TIMESTAMP(),revocation_reason='passkey_revoked' WHERE user_id=? AND login_method='passkey' AND revoked_at IS NULL",[u.id]);
   await record(db,req,u.id,"STAFF_PASSKEY_REVOKED","Staff passkey revoked; existing passkey sessions ended.");
  });
  const notice=await notifyStaffAccount({userId:req.user.id,event:"passkey_removed",actorId:req.user.id,branchId:req.user.branch_id});
  res.json({status:"success",account_sms_status:notice.status,message:"Passkey removed. Existing passkey sessions have ended."});
 }));
}
module.exports={mountStaffPasskeys,relyingParty,userHandle,verifyPasskeyAssertion,discoverableHandleMatches,discoverableOptions,accountPortalHandles};
