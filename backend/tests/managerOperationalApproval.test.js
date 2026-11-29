"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {canReviewOperationalKind,managerCanReviewRequest}=require("../services/operationalReviewerPolicy");
test("managers may review ordinary operational approvals by another known staff member only",()=>{
 for(const kind of ["return_refund","sale_edit","sale_void"]){
  assert.equal(canReviewOperationalKind("manager",kind),true);
  assert.equal(managerCanReviewRequest("manager",7,{requested_by:8,approval_kind:kind}),true);
  assert.equal(managerCanReviewRequest("manager",7,{requested_by:7,approval_kind:kind}),false);
  assert.equal(managerCanReviewRequest("manager",7,{requested_by:null,approval_kind:kind}),false);
 }
 for(const kind of ["product_price_change","product_delete","unknown"])assert.equal(canReviewOperationalKind("manager",kind),false);
 assert.equal(canReviewOperationalKind("cashier","return_refund"),false);
 assert.equal(canReviewOperationalKind("auditor","product_price_change"),true);
});
