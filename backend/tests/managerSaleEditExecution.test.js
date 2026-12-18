"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {pool}=require("../config/db");
const {claimOperationalRequest,hashPayload}=require("../services/operationalApprovalService");
const {verifyIndependentApprover}=require("../routes/saleRoutes");
const {lockSaleCorrectionApproval}=require("../services/saleCorrectionApprovalTransaction");

const manager={id:7,username:"manager-fixture",role:"manager",default_branch_id:2,is_active:1,token_version:0};
const payload={items:[{product_id:5,quantity:1,unit_price:120}],edit_reason:"Correct synthetic item"};
const original={id:91,branch_id:2,entity_id:10,approval_kind:"sale_edit",status:"pending",execution_status:"pending",requested_by:8,requested_by_role:"staff",requester_is_active:1,approval_payload_json:JSON.stringify(payload),approval_payload_hash:hashPayload(payload)};
const execution=(requester=8,role="staff",kind="sale_edit")=>({request_id:91,approval_kind:kind,approved_by:7,requested_by:requester,requester_role:role,reviewer_role:"manager",execution_token_hash:"a".repeat(64),approval_payload_hash:original.approval_payload_hash});

test("manager can claim staff, cashier and their own completed-sale edit with authenticator verification, but only in the selected store",async t=>{
 let row={...original},claimWrites=0,commits=0;
 const connection={async beginTransaction(){},async rollback(){},async commit(){commits++},release(){},
  async query(sql,params){
   if(sql.includes("AS ready"))return [[{ready:6}]];
   if(sql.includes("SELECT branch_id, approval_kind"))return [[row]];
   if(sql.includes("SELECT aur.*"))return [[row]];
   if(sql.includes("FROM users"))return [[manager]];
   if(sql.includes("SET status = 'approved'")){assert.equal(params[0],7);claimWrites++;return [{affectedRows:1}];}
   return [[]];
  }};
 t.mock.method(pool,"getConnection",async()=>connection);
 const req={user:{...manager,branch_id:2,workspace_code:"spare_parts",login_method:"authenticator"}};
 const approve=()=>claimOperationalRequest({req,requestId:91,password:"",reviewNote:"Correct item",authenticatorVerified:true});
 for(const [id,role] of [[8,"staff"],[9,"cashier"],[7,"manager"]]){
  row={...original,requested_by:id,requested_by_role:role};
  const result=await approve();assert.equal(result.reviewer.id,7);assert.equal(result.request.requested_by,id);assert.equal(result.reviewer.review_verification,"authenticator");assert.ok(result.executionToken);
 }
 assert.equal(claimWrites,3);assert.equal(commits,3);
 row={...original,branch_id:3};await assert.rejects(approve(),/not authorized for the request's store/);
 row={...original,requested_by:4,requested_by_role:"manager"};await assert.rejects(approve(),/Another authorized reviewer/);
 row={...original,approval_kind:"sale_void"};await assert.rejects(approve(),/Another authorized reviewer/);
 row={...original,execution_status:"executed"};await assert.rejects(approve(),/already been executed/);
 assert.equal(claimWrites,3);
});

test("sale transaction accepts only a verified manager edit claim, not direct edits, mismatched identities, peer approvals, or voids",async()=>{
 const db={query:async(sql)=>sql.includes("FROM users")?[[manager]]:[[]]};
 const verify=(change={})=>verifyIndependentApprover(db,{currentUserId:8,branchId:2,approverUsername:manager.username,approverPassword:"",approvalKind:"sale_edit",approvalExecution:execution(),...change});
 assert.equal((await verify()).approver.id,7);
 assert.equal((await verify({currentUserId:7,approvalExecution:execution(7,"manager")})).approver.id,7);
 for(const invalid of [
  {approvalExecution:null,approverPassword:"not-authorized"},
  {approvalExecution:{...execution(),approved_by:99}},
  {approvalExecution:{...execution(),reviewer_role:"admin"}},
  {approvalExecution:execution(8,"manager")},
  {approvalKind:"sale_void",approvalExecution:execution(8,"staff","sale_void")},
  {branchId:3},
 ])assert.ok((await verify(invalid)).error);
});

test("sale transaction rechecks the locked requester's role and retains single-use claim integrity",async()=>{
 let row={...original,status:"approved",execution_status:"executing",reviewed_by:7,execution_token_hash:"a".repeat(64)};
 const db={query:async()=>[[row]]};
 const req={user:{id:8},approvalExecution:execution()};
 await lockSaleCorrectionApproval(db,req,"sale_edit",10,2);
 row={...row,requested_by_role:"admin"};
 await assert.rejects(lockSaleCorrectionApproval(db,req,"sale_edit",10,2),/no longer active/);
 row={...row,requested_by:7,requested_by_role:"manager"};
 await lockSaleCorrectionApproval(db,{user:{id:7},approvalExecution:execution(7,"manager")},"sale_edit",10,2);
 row={...row,execution_status:"executed"};
 await assert.rejects(lockSaleCorrectionApproval(db,{user:{id:7},approvalExecution:execution(7,"manager")},"sale_edit",10,2),/no longer active/);
});
