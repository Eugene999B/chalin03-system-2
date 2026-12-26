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

test("quantity report format is a strict whitelist; historical reports never invent selling values",()=>{
 const {buildQuantityReport,quantityReportFormat}=require("../services/sparePartsBlindCountQuantityReport");
 const {restrictedProductCostRoute}=require("../security/productCostPrivacy");
 const items=[{product_id:1,product_name:"One",expected_qty:5,counted_qty:2,unit_cost:876543.21,unit_price:300},{product_id:2,product_name:"Two",expected_qty:7,counted_qty:9,unit_cost:876543.21,unit_price:0},{product_id:3,product_name:"Three",expected_qty:4,counted_qty:null,unit_cost:876543.21,unit_price:100}];
 const session={id:4,title:"Test",status:"submitted",branch_code:"MAIN",branch_name:"Main store",created_at:"2026-12-26T00:00:00Z"};
 const context={stock_date:"2026-12-20",later_products:[{product_id:9,name:"Later",quantity:5,is_active:0}]};
 const hist=quantityAnalysis(items,[],true);
 assert.equal(hist.selling_value.available,false);assert.equal(hist.summary.absolute_variance_units,5);assert.equal(hist.summary.uncounted,1);
 const live=quantityAnalysis(items,[],false);
 assert.equal(live.selling_value.shortage,900);assert.equal(live.selling_value.unpriced_discrepancies,1);
 for(const format of ["quantity-pdf","quantity-docx","quantity-xlsx"]){
  const mode=quantityReportFormat(format);
  assert.equal(restrictedProductCostRoute({user:{role:"auditor"},originalUrl:"/api/spare-parts/stock-counts/4/export",query:{format}}),false);
  for(const ctx of [context,null]){
   const report=buildQuantityReport(session,items,[],ctx,mode,"Auditor");
   assert.ok(report.charts.length);assert.ok(report.rows.length);assert.equal(report.format,mode);
   assert.ok(!JSON.stringify(report).includes("876543.21"));
   assert.ok(!JSON.stringify(report).includes("unit_cost"));
  }
 }
 for(const format of ["pdf","docx","xlsx","quantity-foo",["quantity-pdf"]]){
  assert.equal(quantityReportFormat(format),null);
  assert.equal(restrictedProductCostRoute({user:{role:"auditor"},originalUrl:"/api/spare-parts/stock-counts/4/export",query:{format}}),true);
 }
});
