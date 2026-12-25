"use strict";
const crypto=require("node:crypto");
const {getSmsConfig,sendSms}=require("./smsService");
const {estimateSmsSegments}=require("./smsReliabilityService");
const {classifySubmissionError}=require("./teamSmsPolicy");

const QUEUED="Queued for background team SMS submission.";
const CLAIMED="Background team SMS submission claimed; check provider history before retrying.";
const PAUSE_PREFIX="Bulk provider pause:";
const QUEUE_LOCK="chalin03-team-sms-dispatch-v1";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const getDb=()=>require("../config/db").pool;
const refHash=phone=>crypto.createHash("sha256").update(phone).digest("hex").slice(0,24);
function liveSms(config){return config.enabled&&Boolean(config.senderId)&&((config.provider==="arkesel"&&Boolean(config.arkeselApiKey))||(config.provider==="hubtel"&&Boolean(config.hubtelClientId&&config.hubtelClientSecret)));}
function validCampaignId(id){return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id);}
function campaignRef(prefix,id,legacy=false){return prefix+(legacy?"":"q:")+id+":";}
function summarizeCampaign(id,rows){
 const counts={queued:0,processing:0,accepted:0,delivered:0,failed:0,unknown:0};
 for(const row of rows){
  if(row.status==="pending"&&row.status_reason===QUEUED)counts.queued++;
  else if(row.status==="pending"&&row.status_reason===CLAIMED)counts.processing++;
  else if(row.status==="accepted")counts.accepted++;
  else if(row.status==="delivered")counts.delivered++;
  else if(["failed","undelivered","expired"].includes(row.status))counts.failed++;
  else counts.unknown++;
 }
 return {id,total:rows.length,...counts,created_at:rows[0]?.created_at??null,message:rows[0]?.message??"",last_error:rows.find(r=>String(r.status_reason).startsWith(PAUSE_PREFIX))?.status_reason??null};
}
async function readCampaign(prefix,id,database=getDb(),expectedDigest=null){
 if(!validCampaignId(id))return null;
 const root=campaignRef(prefix,id);
 const [rows]=await database.query("SELECT source_reference,status,status_reason,message,created_at FROM sms_log WHERE source_reference LIKE ? ORDER BY id",[root+"%"]);
 if(expectedDigest&&rows.some(r=>!r.source_reference.startsWith(root+expectedDigest+":"))){const e=Error("This submission identifier was used for a different campaign.");e.statusCode=409;throw e;}
 return rows.length?summarizeCampaign(id,rows):null;
}
async function listCampaigns(prefix,database=getDb()){
 // Aggregate in MySQL: polling work is independent of the number of recipient rows returned to the browser.
 const groupId="CASE WHEN SUBSTRING_INDEX(SUBSTRING_INDEX(source_reference,':',4),':',-1)='q' THEN SUBSTRING_INDEX(SUBSTRING_INDEX(source_reference,':',5),':',-1) ELSE SUBSTRING_INDEX(SUBSTRING_INDEX(source_reference,':',4),':',-1) END";
 const [rows]=await database.query(`SELECT ${groupId} AS id,
  COUNT(*) AS total, SUM(status='pending' AND status_reason=?) AS queued,
  SUM(status='pending' AND status_reason=?) AS processing,
  SUM(status='accepted') AS accepted, SUM(status='delivered') AS delivered,
  SUM(status IN ('failed','undelivered','expired')) AS failed,
  MAX(message) AS message, MIN(created_at) AS created_at,
  MAX(CASE WHEN status_reason LIKE 'Bulk provider pause:%' THEN status_reason END) AS last_error
  FROM sms_log WHERE source_reference LIKE ? GROUP BY ${groupId}
  HAVING SUM(archived_at IS NULL)>0 ORDER BY created_at DESC LIMIT 30`,[QUEUED,CLAIMED,prefix+"%"]);
 return rows.map(r=>{
  const counts=Object.fromEntries(["total","queued","processing","accepted","delivered","failed"].map(k=>[k,Number(r[k])||0]));
  return {...r,...counts,unknown:Math.max(0,counts.total-counts.queued-counts.processing-counts.accepted-counts.delivered-counts.failed)};
 });
}
async function enqueueCampaign({prefix,id,digest,recipients,message,branchId,userId,config,legacy=false,database=getDb()}){
 if(!validCampaignId(id)||!/^[a-f0-9]{64}$/.test(digest)||!recipients.length)throw Error("Invalid reviewed campaign");
 const root=campaignRef(prefix,id,legacy);
 // Keep the old per-batch lock for stale browser clients. A new whole-campaign lock is
 // workspace-wide, so simultaneous clicks with different UUIDs cannot duplicate a review.
 const lock="team-sms:"+crypto.createHash("sha256").update(legacy?prefix+id:prefix+"queue").digest("hex").slice(0,48);
 const conn=await database.getConnection();let held=false,transaction=false;
 try{
  const [[got]]=await conn.query("SELECT GET_LOCK(?,5) AS acquired",[lock]);held=Number(got.acquired)===1;
  if(!held){const error=Error("Campaign submission is busy. Check campaign progress and retry the same submission.");error.statusCode=409;throw error;}
  await conn.beginTransaction();transaction=true;
  const [prior]=await conn.query("SELECT id,source_reference,status,status_reason,message,created_at FROM sms_log WHERE source_reference LIKE ? ORDER BY id",[root+"%"]);
  if(prior.some(r=>r.message!==message||!r.source_reference.startsWith(root+digest+":"))){const e=Error("This submission identifier was used for a different campaign.");e.statusCode=409;throw e;}
  if(!legacy&&prior.length){await conn.commit();transaction=false;return {campaign:summarizeCampaign(id,prior),already_queued:true};}
  if(!legacy){
   const [recent]=await conn.query("SELECT source_reference FROM sms_log WHERE source_reference LIKE ? AND created_at>=DATE_SUB(NOW(),INTERVAL 15 MINUTE) LIMIT 1",[prefix+"q:%:"+digest+":%"]);
   if(recent.length){
    const previousId=recent[0].source_reference.split(":")[4];
    const [same]=await conn.query("SELECT status,status_reason,message,created_at FROM sms_log WHERE source_reference LIKE ? ORDER BY id",[campaignRef(prefix,previousId)+"%"]);
    if(same.length===recipients.length){await conn.commit();transaction=false;return {campaign:summarizeCampaign(previousId,same),already_queued:true};}
   }
  }
  const existing=new Set(prior.map(r=>r.source_reference));
  const metrics=estimateSmsSegments(message);
  // Insert all reviewed recipients atomically in bounded SQL statements. No provider calls
  // are performed inside the HTTP request or database transaction.
  for(let start=0;start<recipients.length;start+=250){
   const values=recipients.slice(start,start+250).map(r=>({
    ref:root+digest+":"+refHash(r.phone),phone:r.phone
   })).filter(r=>!existing.has(r.ref)).map(r=>[branchId,r.phone,message,"other","pending",config.provider,config.senderId,metrics.segment_count,metrics.estimated_credits,r.ref,userId,QUEUED]);
   if(values.length)await conn.query("INSERT INTO sms_log (branch_id,recipient_phone,message,sms_type,status,provider,sender_id,segment_count,estimated_credits,source_reference,sent_by,status_reason) VALUES ?",[values]);
  }
  const [saved]=await conn.query("SELECT id,source_reference,status,status_reason,message,created_at FROM sms_log WHERE source_reference LIKE ? ORDER BY id",[root+"%"]);
  if(saved.length!==recipients.length)throw Error("Campaign recipient count did not match review; nothing was queued.");
  await conn.commit();transaction=false;
  return {campaign:summarizeCampaign(id,saved),already_queued:false,results:legacy?recipients.map(r=>{
   const log=saved.find(s=>s.source_reference===root+digest+":"+refHash(r.phone));
   return {id:r.id,name:r.name,masked_phone:r.masked_phone,status:log.status,status_reason:log.status_reason,log_id:log.id};
  }):undefined};
 }finally{
  if(transaction)await conn.rollback().catch(()=>{});
  if(held)await conn.query("SELECT RELEASE_LOCK(?)",[lock]).catch(()=>{});
  conn.release();
 }
}
function outcomeForResult(result){
 const status=["accepted","delivered","undelivered","expired","failed","delivery_unknown"].includes(result.status)?result.status:"delivery_unknown";
 const reason=status==="accepted"?"Provider accepted; delivery not confirmed.":status==="delivered"?"Provider confirmed delivery.":["failed","undelivered","expired"].includes(status)?"Provider reported "+status+".":"Provider outcome not confirmed.";
 return {status,reason,providerMessageId:result.providerMessageId||null,providerStatus:result.providerStatus||null,pause:status==="delivery_unknown"};
}
function outcomeForError(error){
 const failure=classifySubmissionError(error),code=Number(error?.statusCode);
 const configuration=[401,402,403,404].includes(code);
 const pause=configuration||code===429||failure.status==="delivery_unknown";
 return {...failure,pause,reason:pause?PAUSE_PREFIX+" "+(configuration?"configuration or account issue. ":"temporary or unverified provider response. ")+failure.reason:failure.reason};
}
async function dispatchOne(conn,row,{send=sendSms,config}){
 // Compare-and-set is the duplicate guard even if the advisory-lock connection is lost.
 const [claim]=await conn.query("UPDATE sms_log SET status_reason=?,submitted_at=NOW() WHERE id=? AND status='pending' AND status_reason=? AND archived_at IS NULL",[CLAIMED,row.id,QUEUED]);
 if(Number(claim.affectedRows)!==1)return {pause:false};
 let outcome;
 if(row.provider!==config.provider||row.sender_id!==config.senderId){
  outcome={status:"failed",reason:PAUSE_PREFIX+" configuration or account issue. Provider/sender changed after review; this recipient was not submitted.",providerMessageId:null,providerStatus:null,pause:true};
 }else{
  try{outcome=outcomeForResult(await send({to:row.recipient_phone,message:row.message}));
   if(outcome.pause)outcome.reason=PAUSE_PREFIX+" temporary or unverified provider response. "+outcome.reason;
  }catch(e){outcome=outcomeForError(e);}
 }
 await conn.query("UPDATE sms_log SET status=?,provider_message_id=?,provider_status=?,status_reason=?,last_status_at=NOW(),delivery_confirmed_at=IF(?='delivered',NOW(),NULL) WHERE id=? AND status='pending' AND status_reason=?",[outcome.status,outcome.providerMessageId,outcome.providerStatus,outcome.reason,outcome.status,row.id,CLAIMED]);
 return {pause:outcome.pause};
}
async function drainTeamSmsQueue({database=getDb(),config=getSmsConfig(),send=sendSms,wait=sleep,maxWaves=10}={}){
 if(!liveSms(config))return {processed:0,paused:true};
 const conn=await database.getConnection();let held=false,processed=0;
 try{
  const [[got]]=await conn.query("SELECT GET_LOCK(?,0) AS acquired",[QUEUE_LOCK]);held=Number(got.acquired)===1;
  if(!held)return {processed:0,paused:false};
  // A crash after the claim may have reached the provider. Never automatically resend it.
  await conn.query("UPDATE sms_log SET status='delivery_unknown',status_reason='Interrupted background SMS submission; check provider history before retrying.',last_status_at=NOW() WHERE source_reference LIKE 'team-sms:%' AND status='pending' AND status_reason=? AND submitted_at<DATE_SUB(NOW(),INTERVAL 5 MINUTE)",[CLAIMED]);
  // Fail closed during provider problems; cooldown is stored in history, not process memory.
  const [pauseRows]=await conn.query("SELECT id FROM sms_log WHERE source_reference LIKE 'team-sms:%' AND ((status_reason LIKE 'Bulk provider pause: configuration%' AND last_status_at>DATE_SUB(NOW(),INTERVAL 5 MINUTE)) OR (status_reason LIKE 'Bulk provider pause: temporary%' AND last_status_at>DATE_SUB(NOW(),INTERVAL 1 MINUTE))) LIMIT 1");
  if(pauseRows.length)return {processed:0,paused:true};
  for(let wave=0;wave<maxWaves;wave++){
   const [rows]=await conn.query("SELECT id,recipient_phone,message,provider,sender_id FROM sms_log WHERE status='pending' AND status_reason=? AND source_reference LIKE 'team-sms:%' AND archived_at IS NULL ORDER BY id LIMIT 3",[QUEUED]);
   if(!rows.length)return {processed,paused:false};
   // At most three in flight, with a one-second pause between waves. No huge provider request.
   const results=await Promise.allSettled(rows.map(row=>dispatchOne(conn,row,{send,config})));
   processed+=rows.length;
   if(results.some(r=>r.status==="rejected"||r.value.pause))return {processed,paused:true};
   await wait(1000);
  }
  return {processed,paused:false};
 }finally{
  if(held)await conn.query("SELECT RELEASE_LOCK(?)",[QUEUE_LOCK]).catch(()=>{});
  conn.release();
 }
}
let timer=null,running=false,started=false;
function schedule(delay){
 if(timer)clearTimeout(timer);
 timer=setTimeout(async()=>{
  timer=null;if(running)return;running=true;
  let next=10000;
  try{const result=await drainTeamSmsQueue();if(result.processed&&!result.paused)next=1000;else if(result.paused)next=15000;}
  catch(e){console.warn("Team SMS background queue unavailable:",e?.code||e?.name||"unknown");next=15000;}
  finally{running=false;schedule(next);}
 },delay);
 timer.unref?.();
}
function startTeamSmsQueue(){if(started)return;started=true;schedule(1000);}
function wakeTeamSmsQueue(){if(started&&!running)schedule(10);}
module.exports={QUEUED,CLAIMED,liveSms,validCampaignId,enqueueCampaign,readCampaign,listCampaigns,drainTeamSmsQueue,startTeamSmsQueue,wakeTeamSmsQueue,summarizeCampaign,outcomeForError,outcomeForResult};
