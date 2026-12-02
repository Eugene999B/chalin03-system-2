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

test("real signed WebAuthn assertions require the exact challenge, origin, RP, local user verification and fresh signature counter",async()=>{
 const crypto=require("node:crypto");
 const {verifyPasskeyAssertion}=require("../services/staffPasskeyService");
 const rp=relyingParty("https://work.chalin03.com"),challenge=crypto.randomBytes(32).toString("base64url");
 const pair=crypto.generateKeyPairSync("ec",{namedCurve:"prime256v1"}),jwk=pair.publicKey.export({format:"jwk"});
 // COSE EC2 / ES256 P-256 public key. The private key never leaves the synthetic test authenticator.
 const cose=Buffer.concat([Buffer.from("a5010203262001215820","hex"),Buffer.from(jwk.x,"base64url"),Buffer.from("225820","hex"),Buffer.from(jwk.y,"base64url")]);
 const id=crypto.randomBytes(32).toString("base64url");
 const credential={id,publicKey:new Uint8Array(cose),counter:1};
 function assertion({origin=rp.origin,rpID=rp.rpID,flags=5,counter=2,nonce=challenge}={}){
  const client=Buffer.from(JSON.stringify({type:"webauthn.get",challenge:nonce,origin,crossOrigin:false}));
  const count=Buffer.alloc(4);count.writeUInt32BE(counter);
  const data=Buffer.concat([crypto.createHash("sha256").update(rpID).digest(),Buffer.from([flags]),count]);
  const signature=crypto.sign("sha256",Buffer.concat([data,crypto.createHash("sha256").update(client).digest()]),pair.privateKey);
  return {id,rawId:id,type:"public-key",clientExtensionResults:{},response:{clientDataJSON:client.toString("base64url"),authenticatorData:data.toString("base64url"),signature:signature.toString("base64url"),userHandle:null}};
 }
 const verify=response=>verifyPasskeyAssertion({response,challenge,rp,credential});
 assert.equal((await verify(assertion())).verified,true);
 for(const bad of [{origin:"https://staff.chalin03.com"},{rpID:"staff.chalin03.com"},{flags:1},{counter:1},{nonce:"wrong"}])await assert.rejects(verify(assertion(bad)));
 const forged=assertion();forged.response.signature=crypto.randomBytes(72).toString("base64url");
 await assert.rejects(async()=>{const r=await verify(forged);if(!r.verified)throw Error("Signature rejected");});
});


test("discoverable authentication options never disclose or restrict account credentials",async()=>{
 const {discoverableOptions}=require("../services/staffPasskeyService");
 const options=await discoverableOptions(relyingParty("https://work.chalin03.com"));
 assert.equal(options.rpId,"work.chalin03.com");
 assert.equal(options.userVerification,"required");
 assert.ok(!options.allowCredentials||options.allowCredentials.length===0);
 assert.notEqual(options.challenge,(await discoverableOptions(relyingParty("https://work.chalin03.com"))).challenge);
});
test("discovery requires a nonempty matching current user handle for the exact RP",()=>{
 const {discoverableHandleMatches}=require("../services/staffPasskeyService");
 const rp=relyingParty("https://work.chalin03.com"),u={id:7,token_version:2};
 const saved=process.env.STAFF_PASSWORDLESS_HMAC_KEY;
 process.env.STAFF_PASSWORDLESS_HMAC_KEY=env.STAFF_PASSWORDLESS_HMAC_KEY;
 try{
  const handle=userHandle(u.id,u.token_version,rp.rpID),key={webauthn_user_id:handle};
  const response={response:{userHandle:handle}};
  assert.equal(discoverableHandleMatches(response,key,u,rp),true);
  assert.equal(discoverableHandleMatches({response:{userHandle:null}},key,u,rp),false);
  assert.equal(discoverableHandleMatches({response:{userHandle:"wrong"}},key,u,rp),false);
  assert.equal(discoverableHandleMatches(response,key,{...u,token_version:3},rp),false);
  assert.equal(discoverableHandleMatches(response,key,{...u,id:8},rp),false);
  assert.equal(discoverableHandleMatches(response,key,u,relyingParty("https://staff.chalin03.com")),false);
 }finally{if(saved===undefined)delete process.env.STAFF_PASSWORDLESS_HMAC_KEY;else process.env.STAFF_PASSWORDLESS_HMAC_KEY=saved;}
});

test("passkey management scopes both portal handles to the same account and security generation",()=>{
 const {accountPortalHandles}=require("../services/staffPasskeyService");
 const saved=process.env.STAFF_PASSWORDLESS_HMAC_KEY;
 process.env.STAFF_PASSWORDLESS_HMAC_KEY=env.STAFF_PASSWORDLESS_HMAC_KEY;
 try{
  const u={id:7,token_version:2},portals=accountPortalHandles(u);
  assert.deepEqual(portals.map(p=>p.origin).sort(),["https://staff.chalin03.com","https://work.chalin03.com"]);
  assert.equal(new Set(portals.map(p=>p.handle)).size,2);
  for(const other of [{...u,id:8},{...u,token_version:3}])assert.ok(accountPortalHandles(other).every(p=>!portals.some(q=>q.handle===p.handle)));
 }finally{if(saved===undefined)delete process.env.STAFF_PASSWORDLESS_HMAC_KEY;else process.env.STAFF_PASSWORDLESS_HMAC_KEY=saved;}
});
