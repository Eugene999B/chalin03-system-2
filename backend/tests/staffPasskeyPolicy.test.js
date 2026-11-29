"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {relyingParty,userHandle}=require("../services/staffPasskeyService");
const env={STAFF_PASSWORDLESS_HMAC_KEY:"A".repeat(48)};
test("passkeys are isolated by exact official origin, account and security generation",()=>{
 assert.equal(relyingParty("https://work.chalin03.com").rpID,"work.chalin03.com");
 assert.equal(relyingParty("https://staff.chalin03.com").rpID,"staff.chalin03.com");
 for(const origin of ["https://www.chalin03.com","https://work.chalin03.com.evil.test","http://work.chalin03.com",undefined])assert.equal(relyingParty(origin),null);
 const handle=userHandle(7,1,"work.chalin03.com",env);
 assert.equal(Buffer.from(handle,"base64url").length,32);
 for(const [id,v,rp] of [[8,1,"work.chalin03.com"],[7,2,"work.chalin03.com"],[7,1,"staff.chalin03.com"]])assert.notEqual(userHandle(id,v,rp,env),handle);
});
