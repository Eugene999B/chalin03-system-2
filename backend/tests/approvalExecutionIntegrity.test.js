"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { hashPayload } = require("../services/operationalApprovalService");
const { lockSaleCorrectionApproval, completeSaleCorrectionApproval } = require("../services/saleCorrectionApprovalTransaction");
const { approvalExecutionFailure, requireApprovalHandler, logApprovalExecutionFailure } = require("../services/approvalExecutionErrors");

test("production wrapper sequence retains original transaction functions and guards", () => {
  const originalReturn = require("../routes/returnRoutes");
  const originalProduct = require("../routes/productRoutes");
  require("../services/operationalApprovalBootstrap");
  const protectedProduct = require("../routes/productRoutes");
  require("../services/stockLedgerSummaryBootstrap");
  const wrappedReturn = require("../routes/returnRoutes");
  const wrappedProduct = require("../routes/productRoutes");
  assert.notEqual(wrappedReturn, originalReturn);
  assert.equal(wrappedReturn.executeApprovedReturn, originalReturn.executeApprovedReturn);
  assert.equal(wrappedProduct.recordStockMovement, originalProduct.recordStockMovement);
  assert.ok(wrappedReturn.stack.some(layer => layer.handle === originalReturn));
  assert.ok(wrappedProduct.stack.some(layer => layer.handle === protectedProduct));
  assert.ok(protectedProduct.stack.some(layer => layer.handle === originalProduct));
  for (const [route, handler] of [["expenseRoutes", "recordExpense"],
    ["purchaseRoutes", "recordPurchase"], ["dailyClosingRoutes", "recordClosing"]]) {
    assert.equal(typeof require("../routes/" + route)[handler], "function");
  }
});

for (const kind of ["sale_edit", "sale_void"]) {
  test(kind + " consumes its active approval within the sale transaction and rejects a replay", async () => {
    const payload = { reason: "Test correction" };
    const tokenHash = "a".repeat(64);
    const row = { id: 3, approval_kind: kind, status: "approved", execution_status: "executing",
      entity_id: 11, branch_id: 2, requested_by: 4, reviewed_by: 5, requester_is_active: 1,
      execution_token_hash: tokenHash, approval_payload_json: JSON.stringify(payload),
      approval_payload_hash: hashPayload(payload) };
    const req = { user: { id: 4 }, approvalExecution: { request_id: 3, approval_kind: kind,
      approved_by: 5, execution_token_hash: tokenHash, approval_payload_hash: hashPayload(payload) } };
    const db = { async query(sql, params) {
      if (/SELECT aur\.\*/.test(sql)) {
        assert.match(sql, /FOR UPDATE/);
        return [[{...row}]];
      }
      assert.match(sql, /UPDATE audit_unlock_requests SET execution_status='executed'/);
      if (row.execution_status !== "executing" || params[3] !== row.execution_token_hash) return [{affectedRows:0}];
      row.execution_status = "executed";
      row.execution_token_hash = null;
      return [{affectedRows:1}];
    }};
    await assert.rejects(lockSaleCorrectionApproval(db, req, kind, 12, 2), /no longer active/);
    await lockSaleCorrectionApproval(db, req, kind, 11, 2);
    await completeSaleCorrectionApproval(db, req, 11, kind);
    await assert.rejects(lockSaleCorrectionApproval(db, req, kind, 11, 2), /no longer active/);
    await assert.rejects(completeSaleCorrectionApproval(db, req, 11, kind), /no longer active/);
    await lockSaleCorrectionApproval(db, {user:{id:4}}, kind, 11, 2);
  });
}

test("execution errors distinguish database availability, business conflicts and missing handlers without leaking SQL", t => {
  const error = Object.assign(new Error("SELECT private customer data"), {code:"ECONNREFUSED"});
  assert.equal(approvalExecutionFailure(error).status, 503);
  assert.doesNotMatch(approvalExecutionFailure(error).message, /private customer data/);
  assert.throws(() => requireApprovalHandler(undefined), e => e.code === "APPROVAL_HANDLER_UNAVAILABLE");
  assert.equal(approvalExecutionFailure(Object.assign(new Error("Stock changed"), {statusCode:409})).message, "Stock changed");
  const mock=t.mock.method(console, "error", () => {});
  logApprovalExecutionFailure({id:42,approval_kind:"return_refund",approval_payload:{secret:"private"}}, "transaction", error);
  assert.deepEqual(mock.mock.calls[0].arguments[1], {request_id:42,approval_kind:"return_refund",stage:"transaction",
    error_code:"ECONNREFUSED",status:null,error_type:"Error"});
});
