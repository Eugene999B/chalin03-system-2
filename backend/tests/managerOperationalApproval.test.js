"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {canReviewOperationalKind,managerCanReviewRequest}=require("../services/operationalReviewerPolicy");
test("administrators can review staff requests; managers can review staff price/refund/edit requests and confirm their own refund or sale edit; auditors cannot review",()=>{
 for(const kind of ["return_refund","sale_edit","sale_void","product_price_change","product_delete"]){
  assert.equal(canReviewOperationalKind("admin",kind),true);
  assert.equal(managerCanReviewRequest("admin",7,{requested_by:8,approval_kind:kind}),true);
  for(const role of ["auditor","cashier","staff"]){
   assert.equal(canReviewOperationalKind(role,kind),false);
   assert.equal(managerCanReviewRequest(role,7,{requested_by:8,approval_kind:kind}),false);
   assert.equal(managerCanReviewRequest(role,7,{requested_by:7,approval_kind:kind}),false);
  }
  assert.equal(canReviewOperationalKind("manager",kind),["return_refund","product_price_change","sale_edit"].includes(kind));
  for(const lower of ["cashier","staff"]) assert.equal(managerCanReviewRequest("manager",7,{requested_by:8,requested_by_role:lower,approval_kind:kind}),["return_refund","product_price_change","sale_edit"].includes(kind));
  for(const peer of ["manager","admin","auditor"]) assert.equal(managerCanReviewRequest("manager",7,{requested_by:8,requested_by_role:peer,approval_kind:kind}),false);
  assert.equal(managerCanReviewRequest("manager",7,{requested_by:8,approval_kind:kind}),false);
  assert.equal(managerCanReviewRequest("manager",7,{requested_by:7,approval_kind:kind}),["return_refund","sale_edit"].includes(kind));
 }
 assert.equal(managerCanReviewRequest("manager",7,{requested_by:null,approval_kind:"return_refund"}),false);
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

test("auditor read-only review and manager refund alerts are enforced at the execution boundary",()=>{
 const fs=require("node:fs"),path=require("node:path");
 const read=p=>fs.readFileSync(path.join(__dirname,"../..",p),"utf8");
 const routes=read("backend/routes/operationalApprovalRoutes.js");
 const service=read("backend/services/operationalApprovalService.js");
 const returns=read("backend/routes/returnRoutes.js");
 const sales=read("backend/routes/saleRoutes.js");
 const launcher=read("frontend/src/components/OperationalApprovalLauncher.jsx");
 assert.match(routes,/\["admin","manager"\]\.includes\(role\)/);
 assert.match(routes,/Number\(request.branch_id\)!==getBranchId\(req\)/);
 assert.match(service,/const kinds = \[\.\.\.AUDIT_VISIBLE_KINDS\]/);
 assert.match(returns,/approverRole === "manager" &&\s*approvalExecution\?\.approval_kind === "return_refund"/);
 assert.match(returns,/recordManagerRefundAlerts\(connection,managerRefundAlert\)/);
 assert.match(returns,/await connection.commit\(\);\s*const notification=managerRefundAlert\?await notifyRefundChange/);
 assert.match(sales,/if \(approverRole !== "admin" && !verifiedManagerEdit\)/);
 assert.match(launcher,/if \(!isAdmin\) return false/);
});
