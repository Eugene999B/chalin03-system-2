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
 for(const kind of ["return_refund","sale_edit","sale_void","product_price_change"]){
  assert.equal(canReviewOperationalKind("auditor",kind),true);
  assert.equal(managerCanReviewRequest("auditor",7,{requested_by:8,approval_kind:kind}),true);
  assert.equal(managerCanReviewRequest("auditor",7,{requested_by:7,approval_kind:kind}),false);
  assert.equal(managerCanReviewRequest("auditor",7,{requested_by:null,approval_kind:kind}),false);
 }
 for(const kind of ["product_delete","audit_unlock","unknown"]){
  assert.equal(canReviewOperationalKind("auditor",kind),false);
  assert.equal(managerCanReviewRequest("auditor",7,{requested_by:8,approval_kind:kind}),false);
 }
});

test("only validated internal refund execution can replace password forwarding",()=>{
 const {validateReturnCreateRequest}=require("../validation/financialRequestValidators");
 const body={sale_id:1,product_id:1,quantity:1,reason:"Synthetic refund",return_type:"refund",refund_amount:25,refund_method:"cash",approver_username:"reviewer"};
 assert.equal(validateReturnCreateRequest({body}).ok,false);
 assert.equal(validateReturnCreateRequest({body:{...body,approvalExecution:{request_id:7,approval_kind:"return_refund",approved_by:8,requested_by:9}}}).ok,false);
 assert.equal(validateReturnCreateRequest({body,approvalExecution:{request_id:7,approval_kind:"return_refund",approved_by:8,requested_by:9}}).ok,true);
 assert.equal(validateReturnCreateRequest({body,approvalExecution:{request_id:7,approval_kind:"sale_void",approved_by:8,requested_by:9}}).ok,false);
});
test("independence is enforced in route, locked review and verified internal execution",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const read=p=>fs.readFileSync(path.join(__dirname,"../..",p),"utf8");
 const routes=read("backend/routes/operationalApprovalRoutes.js"),service=read("backend/services/operationalApprovalService.js"),execution=read("backend/middleware/operationalApprovalExecutionMiddleware.js");
 assert.match(routes,/managerCanReviewRequest\(role,getUserId\(req\),request\)/);
 assert.match(service,/managerCanReviewRequest\(getRole\(req\),getUserId\(req\),request\)/);
 assert.match(execution,/managerCanReviewRequest/);
 assert.match(execution,/restoreOperationalExecutionActor/);
 assert.match(routes,/verifyStaffProtectedAction/);
 assert.match(service,/legacyStaffLoginRetired/);
});

test("auditor authorization is enforced from queue through financial execution",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const read=p=>fs.readFileSync(path.join(__dirname,"../..",p),"utf8");
 const routes=read("backend/routes/operationalApprovalRoutes.js");
 const service=read("backend/services/operationalApprovalService.js");
 const returns=read("backend/routes/returnRoutes.js");
 const sales=read("backend/routes/saleRoutes.js");
 const launcher=read("frontend/src/components/OperationalApprovalLauncher.jsx");
 assert.match(routes,/role==="manager"\|\|role==="auditor"/);
 assert.match(routes,/Number\(request.branch_id\)!==getBranchId\(req\)/);
 assert.match(service,/\["manager","auditor"\]\.includes\(activeRole\)/);
 assert.match(service,/const kinds = \[\.\.\.AUDITOR_KINDS\]/);
 assert.match(returns,/approverRole === "auditor" &&\s*approvalExecution\?\.approval_kind === "return_refund"/);
 assert.match(sales,/approverRole === "auditor" &&\s*\["sale_edit", "sale_void"\]\.includes\(approvalExecution\?\.approval_kind\)/);
 assert.match(launcher,/\["manager","auditor"\]\.includes\(role\)/);
});
