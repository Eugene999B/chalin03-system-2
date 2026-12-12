"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {noticeText,profileEvent,notifyStaffAccount}=require("../services/staffAccountNoticeService");
const baseline={id:12,role:"staff",phone:"0241234567",is_active:1,branches:[{id:2},{id:1}]};
function fixture({ok=true,enabled=true,provider="arkesel"}={}){
 const messages=[];
 const deps={db:{query:async(sql,args)=>{assert.deepEqual(args,[12]);return [[{...baseline,role:"manager",default_branch_id:2,login_phone_normalized:"+233241234567"}]];}},config:()=>({enabled,provider}),send:async m=>{messages.push(m);return {ok,status:ok?"submitted":"failed"};}};
 return {messages,deps};
}
test("role changes notify the affected staff member with old and new role",async()=>{
 const {messages,deps}=fixture();
 const r=await notifyStaffAccount({userId:12,event:"role_changed",actorId:1,details:{previousRole:"staff"}},deps);
 assert.equal(r.status,"submitted");assert.equal(messages.length,1);
 assert.equal(messages[0].phone,"+233241234567");assert.equal(messages[0].branchId,2);
 assert.match(messages[0].message,/Staff to Manager/);assert.equal(messages[0].sentBy,1);
});
test("setup confirmation and passkey changes never include caller supplied security secrets",()=>{
 for(const event of ["enrolled","authenticator_rotated","authenticator_reset","passkey_added","passkey_removed"]){
 const m=noticeText(event,{role:"admin",code:"135790",secret:"secret-test"});
 assert.ok(m.startsWith("CHALIN03:"));assert.doesNotMatch(m,/135790|secret-test/);
 }
});
test("unverified changed number does not receive sensitive account details",async()=>{
 const {messages,deps}=fixture();
 await notifyStaffAccount({userId:12,event:"role_changed",previousPhone:"0201234567",details:{previousRole:"staff"}},deps);
 assert.equal(messages.length,1);assert.equal(messages[0].phone,"+233201234567");
 assert.match(messages[0].message,/registered phone number/);assert.doesNotMatch(messages[0].message,/Manager/);
});
test("unchanged profile and reordered branches produce no notice",()=>{
 assert.equal(profileEvent(baseline,{...baseline,branches:[{id:1},{id:2}]}).event,null);
 assert.equal(profileEvent(baseline,{...baseline,role:"manager"}).event,"role_changed");
 assert.equal(profileEvent(baseline,{...baseline,is_active:0}).event,"disabled");
});
test("SMS provider failure is reported without throwing and mock delivery is not claimed",async()=>{
 const a=fixture({ok:false});
 assert.equal((await notifyStaffAccount({userId:12,event:"enrolled"},a.deps)).status,"failed");
 const b=fixture({provider:"mock"});
 assert.equal((await notifyStaffAccount({userId:12,event:"enrolled"},b.deps)).status,"sms_unavailable");assert.equal(b.messages.length,0);
});
