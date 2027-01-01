"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {SETUP_GUIDE,sendSetupInvitation,invitationFeedback}=require("../services/staffInvitationSmsService");
const {estimateSmsSegments}=require("../services/smsReliabilityService");
const input={branchId:1,phone:"0241234567",link:"https://work.chalin03.com/login#invite=synthetic-test",sentBy:1,sourceReference:"test-invite"};
test("invitation sends two ordered SMS submissions with no private link in instructions or log",async()=>{
 const calls=[];
 const result=await sendSetupInvitation(input,async x=>{calls.push(x);return {ok:true,status:"submitted"};});
 assert.equal(calls.length,2);assert.ok(calls[0].message.includes(input.link));assert.ok(!calls[0].logMessage.includes(input.link));assert.equal(calls[1].message,SETUP_GUIDE);assert.ok(!calls[1].message.includes(input.link));assert.equal(calls[1].phone,calls[0].phone);assert.equal(calls[1].sourceReference,"test-invite-guide");
 assert.equal(result.guide_accepted,true);assert.match(invitationFeedback(result),/instructions SMS submitted/);
 assert.ok(SETUP_GUIDE.length<=480);assert.ok(estimateSmsSegments(SETUP_GUIDE).segment_count<=3);
 for(const word of ["Google Authenticator","Manual setup key","Time based","backup codes","passkey"])assert.ok(SETUP_GUIDE.includes(word));
});
test("failed link does not send misleading instructions",async()=>{
 let calls=0;const r=await sendSetupInvitation(input,async()=>{calls++;return {ok:false,status:"failed"};});assert.equal(calls,1);assert.equal(r.guide_status,"not_sent");assert.equal(r.accepted,false);
});
test("failed guide does not hide successful invitation or claim delivery",async()=>{
 let calls=0;const r=await sendSetupInvitation(input,async()=>{if(++calls===2)throw Error("fixture provider failure");return {ok:true,status:"submitted"};});assert.equal(r.accepted,true);assert.equal(r.guide_status,"failed");assert.match(invitationFeedback(r),/instructions SMS was not accepted/);
});
test("uncertain delivery is identified as unconfirmed",async()=>{
 const r=await sendSetupInvitation(input,async()=>({ok:true,status:"delivery_unknown"}));assert.match(invitationFeedback(r),/not yet confirmed/);
});
