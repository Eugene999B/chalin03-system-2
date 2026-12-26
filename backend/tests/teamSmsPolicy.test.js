"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {uniqueRecipients,chooseRecipients,fingerprint,messageText,classifySubmissionError,manualRecipient}=require("../services/teamSmsPolicy");
test("team audience deduplicates phone numbers and skips invalid numbers",()=>{const a=uniqueRecipients([{id:1,name:"A",phone:"0241234567"},{id:2,name:"B",phone:"+233241234567"},{id:3,name:"C",phone:"bad"}]);assert.equal(a.recipients.length,1);assert.equal(a.duplicates,1);assert.equal(a.invalid,1);assert.equal(a.recipients[0].masked_phone,"+23324****567");});
test("selection cannot add outside audience; preview fingerprint binds message and recipients",()=>{const a=uniqueRecipients([{id:1,phone:"0241234567"},{id:2,phone:"0541234567"}]).recipients;assert.throws(()=>chooseRecipients(a,"selected",[3]));assert.equal(chooseRecipients(a,"selected",[1]).length,1);assert.notEqual(fingerprint(a,"A"),fingerprint(a,"B"));assert.notEqual(fingerprint(a,"A"),fingerprint([a[0]],"A"));assert.throws(()=>messageText("a".repeat(481)));});

test("explicit provider rejection differs from uncertain transport failure",()=>{assert.equal(classifySubmissionError({statusCode:403}).status,"failed");assert.match(classifySubmissionError({statusCode:403}).reason,/sender approval/);assert.equal(classifySubmissionError({statusCode:500}).status,"delivery_unknown");assert.equal(classifySubmissionError({statusCode:408}).status,"delivery_unknown");assert.equal(classifySubmissionError(new Error("secret-token")).status,"delivery_unknown");assert.ok(!classifySubmissionError(new Error("secret-token")).reason.includes("secret-token"));});

test("manual Ghana mobile number is normalized, masked and bound to preview",()=>{const local=manualRecipient("024 123 4567"),intl=manualRecipient("+233241234567");assert.equal(local.phone,intl.phone);assert.equal(local.masked_phone,"+23324****567");assert.equal(fingerprint([local],"Test"),fingerprint([intl],"Test"));assert.notEqual(fingerprint([local],"Test"),fingerprint([manualRecipient("0541234567")],"Test"));for(const bad of ["024123456","abc0241234567","+1234567890","0301234567",null])assert.throws(()=>manualRecipient(bad));});

const {MAX_BATCH,campaignBatches}=require("../services/teamSmsPolicy");
test("all-mode review includes more than 100 eligible recipients without duplicate batches",()=>{
 const raw=Array.from({length:1201},(_,i)=>({id:i+1,phone:"024"+String(i+1000000)}));
 raw.push({id:1202,phone:"+233241000000"},{id:1203,phone:"invalid"});
 const {recipients,invalid,duplicates}=uniqueRecipients(raw);
 assert.equal(recipients.length,1201);assert.equal(invalid,1);assert.equal(duplicates,1);
 const selected=chooseRecipients(recipients,"all",[]),batches=campaignBatches(selected,"Test");
 assert.deepEqual(batches.flatMap(b=>b.ids),selected.map(r=>r.id));
 assert.ok(batches.every(b=>b.count<=MAX_BATCH&&b.count>0));
 for(const batch of batches)assert.equal(batch.fingerprint,fingerprint(chooseRecipients(recipients,"selected",batch.ids),"Test"));
 assert.notEqual(batches[0].fingerprint,fingerprint(chooseRecipients(recipients,"selected",batches[0].ids),"Different message"));
 assert.throws(()=>chooseRecipients(recipients,"selected",[1202]));
});
