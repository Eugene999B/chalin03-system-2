"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {QUEUED,CLAIMED,enqueueCampaign,drainTeamSmsQueue,readCampaign,summarizeCampaign}=require("../services/teamSmsQueueService");
const {fingerprint}=require("../services/teamSmsPolicy");
const config={enabled:true,provider:"arkesel",senderId:"TEST",arkeselApiKey:"mock"};
const prefix="team-sms:spare_parts:1:",id="aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa",id2="bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb";
function fakeDb(){
 let rows=[],snapshot=null,insertCalls=0,failInsert=0,lock=false;
 const conn={
  async beginTransaction(){snapshot=structuredClone(rows);},
  async commit(){snapshot=null;},
  async rollback(){if(snapshot)rows=snapshot;snapshot=null;},
  release(){},
  async query(sql,p=[]){
   if(sql.includes("GET_LOCK")){if(lock)return [[{acquired:0}]];lock=true;return [[{acquired:1}]];}
   if(sql.includes("RELEASE_LOCK")){lock=false;return [[{}]];}
   if(sql.startsWith("SELECT source_reference FROM")){const pat=p[0],re=new RegExp("^"+pat.replaceAll("%",".*")+"$");return [rows.filter(r=>re.test(r.source_reference)).slice(0,1)];}
   if(sql.startsWith("SELECT")&&sql.includes("source_reference LIKE ?")){const pat=p[0].slice(0,-1);return [rows.filter(r=>r.source_reference.startsWith(pat))];}
   if(sql.startsWith("INSERT INTO sms_log")){
    insertCalls++;if(failInsert===insertCalls)throw Error("Simulated transaction interruption");
    for(const v of p[0])rows.push({id:rows.length+1,branch_id:v[0],recipient_phone:v[1],message:v[2],status:v[4],provider:v[5],sender_id:v[6],source_reference:v[9],status_reason:v[11],created_at:new Date()});
    return [{affectedRows:p[0].length}];
   }
   if(sql.startsWith("UPDATE sms_log SET status='delivery_unknown'")){
    for(const r of rows)if(r.status==="pending"&&r.status_reason===CLAIMED&&r.old){r.status="delivery_unknown";r.status_reason="Interrupted background SMS submission";}
    return [{affectedRows:0}];
   }
   if(sql.startsWith("SELECT id FROM sms_log WHERE source_reference"))return [rows.filter(r=>r.status_reason.startsWith("Bulk provider pause:"))];
   if(sql.startsWith("SELECT id,recipient_phone"))return [rows.filter(r=>r.status==="pending"&&r.status_reason===QUEUED).slice(0,3)];
   if(sql.startsWith("UPDATE sms_log SET status_reason")){
    const r=rows.find(x=>x.id===p[1]&&x.status==="pending"&&x.status_reason===p[2]);if(!r)return [{affectedRows:0}];r.status_reason=p[0];return [{affectedRows:1}];
   }
   if(sql.startsWith("UPDATE sms_log SET status=?")){
    const r=rows.find(x=>x.id===p[5]&&x.status==="pending"&&x.status_reason===p[6]);if(!r)return [{affectedRows:0}];Object.assign(r,{status:p[0],provider_message_id:p[1],status_reason:p[3]});return [{affectedRows:1}];
   }
   throw Error("Unexpected query: "+sql);
  },
 };
 return {query:conn.query,getConnection:async()=>conn,get rows(){return rows;},get insertCalls(){return insertCalls;},set failInsert(n){failInsert=n;}};
}
const recipients=n=>Array.from({length:n},(_,i)=>({id:i+1,name:"Test recipient",phone:"+23324"+String(1000000+i),masked_phone:"+23324****000"}));
const input=(db,n=2005,uuid=id)=>{const selected=recipients(n),message="Test";return {prefix,id:uuid,digest:fingerprint(selected,message),recipients:selected,message,branchId:1,userId:7,config,database:db};};
test("entire 2,005-recipient campaign is durably queued without a provider call, and duplicate POSTs do not insert extra rows",async()=>{
 const db=fakeDb();const result=await enqueueCampaign(input(db));
 assert.equal(result.campaign.total,2005);assert.equal(result.campaign.queued,2005);assert.equal(db.insertCalls,9);
 const duplicate=await enqueueCampaign(input(db));assert.equal(duplicate.already_queued,true);assert.equal(duplicate.campaign.total,2005);
 const sameReview=await enqueueCampaign(input(db,2005,id2));assert.equal(sameReview.already_queued,true);assert.equal(sameReview.campaign.id,id);assert.equal(db.rows.length,2005);
 const found=await readCampaign(prefix,id,db);assert.equal(found.total,2005);
});
test("failed insert rolls back all queued rows; retry records every recipient exactly once",async()=>{
 const db=fakeDb();db.failInsert=2;await assert.rejects(enqueueCampaign(input(db)),/interruption/);assert.equal(db.rows.length,0);
 const result=await enqueueCampaign(input(db));assert.equal(result.campaign.queued,2005);assert.equal(db.rows.length,2005);
});
test("background drain survives interruption and never resends claimed or accepted recipients",async()=>{
 const db=fakeDb();await enqueueCampaign(input(db,10));
 db.rows[0].status_reason=CLAIMED;db.rows[0].old=true;
 const sent=[];let active=0,maxActive=0;const send=async({to})=>{sent.push(to);active++;maxActive=Math.max(maxActive,active);await new Promise(r=>setImmediate(r));active--;return {status:"accepted",providerMessageId:"id-"+to};};
 await drainTeamSmsQueue({database:db,config,send,wait:async()=>{},maxWaves:1});
 assert.equal(sent.length,3);assert.equal(db.rows[0].status,"delivery_unknown");
 await drainTeamSmsQueue({database:db,config,send,wait:async()=>{}});
 assert.equal(sent.length,9);assert.equal(new Set(sent).size,9);assert.ok(maxActive<=3);
 assert.equal(summarizeCampaign(id,db.rows).accepted,9);assert.equal(summarizeCampaign(id,db.rows).unknown,1);
});
test("provider rate limiting pauses remaining recipients; uncertain outcomes are never automatically retried",async()=>{
 const db=fakeDb();await enqueueCampaign(input(db,12));
 let calls=0;const send=async()=>{calls++;const e=Error("rate limited");e.statusCode=429;throw e;};
 const result=await drainTeamSmsQueue({database:db,config,send,wait:async()=>{}});
 assert.equal(result.paused,true);assert.equal(calls,3);
 assert.equal(summarizeCampaign(id,db.rows).queued,9);assert.equal(summarizeCampaign(id,db.rows).unknown,3);
 await drainTeamSmsQueue({database:db,config,send,wait:async()=>{}});assert.equal(calls,3);
});
test("legacy browser batch uses the same stored references and never re-enqueues previously processed rows",async()=>{
 const db=fakeDb();const opts={...input(db,25),legacy:true};
 const initial=await enqueueCampaign(opts);assert.equal(initial.results.length,25);db.rows[0].status="accepted";db.rows[0].status_reason="Provider accepted";
 const retry=await enqueueCampaign(opts);assert.equal(retry.results.length,25);assert.equal(retry.results[0].status,"accepted");assert.equal(db.rows.length,25);
});
