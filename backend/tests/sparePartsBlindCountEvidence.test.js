"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {normalizeEvidence,groupEvidence,resolveGroup,quantityAnalysis,fingerprint}=require("../services/sparePartsBlindCountEvidence");
const raw=(id,status,count,printed=5)=>({product_id:id,status,counted_qty:count,printed_qty:printed,source:"Signed sheet",page:1,row:id||1});
test("explicit zero, not counted, conflicts and repeated rows stay distinct",()=>{
 const records=normalizeEvidence([raw(1,"zero",0,0),raw(2,"uncounted",5),raw(3,"balanced",3,3),raw(3,"excess",4,3),raw(4,"balanced",3,3),raw(4,"balanced",3,3)]);
 const g=groupEvidence(records);
 assert.equal(resolveGroup(g.get(1)).actual,0);
 assert.equal(resolveGroup(g.get(2)).actual,null);
 assert.equal(resolveGroup(g.get(3)).status,"Conflicting evidence");
 assert.equal(resolveGroup(g.get(4)).actual,3);
 assert.equal(resolveGroup(g.get(5)).status,"Not in documents");
});
test("quantity report never treats uncounted or unregistered items as shortages or includes financial data",()=>{
 const records=normalizeEvidence([raw(1,"shortage",2),raw(2,"unconfirmed",1),{...raw(null,"unregistered",9,null),name:"New part"}]);
 const rows=[{product_id:1,product_name:"One",expected_qty:5,counted_qty:2,unit_cost:99},{product_id:2,product_name:"Two",expected_qty:7,counted_qty:null,unit_cost:99},{product_id:3,product_name:"Three",expected_qty:4,counted_qty:null,unit_cost:99}];
 const result=quantityAnalysis(rows,records,true);
 assert.equal(result.summary.shortage_units,3);assert.equal(result.summary.uncounted_opening_units,11);
 assert.equal(result.summary.not_in_documents,1);assert.equal(result.summary.unregistered_units,9);
 assert.equal(result.summary.unmatched_id_rows,0);assert.ok(!JSON.stringify(result).includes("unit_cost"));
 assert.notEqual(fingerprint(1,"2026-12-20",records),fingerprint(2,"2026-12-20",records));
});
test("rejects invalid quantities, unknown statuses and missing source identity",()=>{
 assert.throws(()=>normalizeEvidence([raw(1,"shortage",-1)]));
 assert.throws(()=>normalizeEvidence([raw(1,"zero",2)]));
 assert.throws(()=>normalizeEvidence([raw(1,"duplicate",2)]));
 assert.throws(()=>normalizeEvidence([{...raw(1,"balanced",2),source:""}]));
});
