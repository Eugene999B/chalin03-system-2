"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { pool } = require("../config/db");
// Match the production preload sequence rather than testing only the raw routes.
require("../services/operationalApprovalBootstrap");
require("../services/stockLedgerSummaryBootstrap");
const { hashPayload } = require("../services/operationalApprovalService");
const { executeApprovedReturn } = require("../routes/returnRoutes");
const approvalRouter = require("../routes/operationalApprovalRoutes");

const payload = { sale_id: 14, product_id: 5, quantity: 2, reason: "Customer brought items back",
  return_type: "stock_only", refund_amount: 0, refund_method: "none", refund_reference: "" };
const receipt = { id: 14, branch_id: 7, sale_status: "completed", is_voided: 0, receipt_number: "TEST",
  amount_paid: 100, subtotal: 100, discount_amount: 0, tax_amount: 0, total: 100 };
const line = { product_id: 5, product_name: "Part", quantity_sold: 10, quantity_returned: 0, historical_item_gross: 100 };

test("staff stock-only return submits approval evidence without stock or payout", async t => {
  const statements = [];
  const conn = {
    beginTransaction: async () => {}, rollback: async () => {}, release() {},
    commit: async () => statements.push(["COMMIT"]),
    async query(sql, values) {
      statements.push([sql, values]);
      if (/FROM sales s/.test(sql)) return [[receipt]];
      if (/FROM sale_items si/.test(sql)) return [[line]];
      if (/AS ready/.test(sql)) return [[{ ready: 6 }]];
      if (/INSERT INTO audit_unlock_requests/.test(sql)) {
        assert.equal(values[9], 0);
        assert.deepEqual(JSON.parse(values[10]), payload);
        return [{ insertId: 29 }];
      }
      if (/INSERT INTO notifications/.test(sql)) return [{ insertId: 1 }];
      return [[]];
    }
  };
  t.mock.method(pool, "getConnection", async () => conn);
  const handler = approvalRouter.stack.find(layer => layer.route?.path === "/operational/return-refund").route.stack.at(-1).handle;
  const req = { user: { id: 93, role: "staff", branch_id: 7 }, body: payload };
  let code, result;
  const res = { status(n) { code=n; return this; }, json(v) { result=v; return v; } };
  await handler(req, res);
  assert.equal(code, 201, JSON.stringify(result));
  assert.equal(result.pending_approval, true);
  assert.ok(!statements.some(([sql]) => /INSERT INTO returns|UPDATE products/.test(sql)));
  assert.equal(statements.at(-1)[0], "COMMIT");
  await handler({ ...req, body: { ...payload, refund_amount: 5 } }, res);
  assert.equal(code, 400);
});

test("manager-approved stock-only return posts quantity once, no payout, and records named reviewer", async t => {
  let stock = 10, executed = false, inserts = 0;
  const request = { id: 29, branch_id: 7, entity_id: 14, requested_by: 93, requested_by_role: "staff",
    reviewed_by: 9, approval_kind: "return_refund", status: "approved", execution_status: "executing",
    approval_payload: payload, approval_payload_json: JSON.stringify(payload), approval_payload_hash: hashPayload(payload),
    execution_token_hash: crypto.createHash("sha256").update("test-token").digest("hex") };
  const claim = { request, reviewer: { id: 9, username: "manager", role: "manager" }, executionToken: "test-token" };
  const conn = {
    beginTransaction: async () => {}, rollback: async () => {}, release() {}, commit: async () => {},
    async query(sql, values) {
      if (/FROM sales\s+WHERE/.test(sql)) return [[receipt]];
      if (/FROM audit_unlock_requests aur/.test(sql)) return [[{ ...request, execution_status: executed ? "executed" : "executing" }]];
      if (/FROM users WHERE id =/.test(sql)) return [[{ id: 93, role: "staff", is_active: 1, default_branch_id: 7 }]];
      if (/FROM sale_items si/.test(sql)) return [[line]];
      if (/FROM products\s+WHERE/.test(sql)) return [[{ id: 5, branch_id: 7 }]];
      if (/AS returned_quantity/.test(sql)) return [[{ returned_quantity: 0, previously_refunded: 0 }]];
      if (/FROM users\s+WHERE username/.test(sql)) return [[{ id: 9, role: "manager", username: "manager", full_name: "Manager", is_active: 1, default_branch_id: 7 }]];
      if (/INSERT INTO returns/.test(sql)) {
        assert.equal(values[5], "stock_only"); assert.equal(values[6], 0); assert.equal(values[7], "none");
        assert.equal(values[9], 93); assert.equal(values[10], 9);
        inserts++; return [{ insertId: 44 }];
      }
      if (/UPDATE products/.test(sql)) stock += values[0];
      if (/SET execution_status = 'executed'/.test(sql)) { executed=true; return [{ affectedRows: 1 }]; }
      return [[]];
    }
  };
  t.mock.method(pool, "getConnection", async () => conn);
  await assert.rejects(executeApprovedReturn({ ...claim, executionToken: "wrong" }), /invalid or no longer active/);
  assert.equal(stock, 10);
  const result = await executeApprovedReturn(claim);
  assert.equal(result.return_record.refund_amount, 0);
  assert.equal(result.return_record.approved_by, "Manager");
  assert.equal(stock, 12);
  await assert.rejects(executeApprovedReturn(claim), /invalid or no longer active/);
  assert.equal(stock, 12);
  assert.equal(inserts, 1);
});

test("employees use the full daily closing form while only posted financial refunds reduce expected money", () => {
  const read = file => fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8");
  const ui = read("frontend/src/pages/DailyClosingPage.jsx");
  const backend = read("backend/routes/dailyClosingRoutes.js");
  const single = read("frontend/src/pages/ReturnsPage.jsx");
  const multi = read("frontend/src/components/MultiItemReturnPanel.jsx");
  assert.doesNotMatch(ui, /<StaffClosingSubmission/);
  assert.match(ui, /<ManagementClosingPage key=/);
  assert.match(ui, /closingLocked = alreadyClosed \|\| pendingClosing/);
  assert.match(backend, /"\/summary",\s+requireAuth,\s+storeOperator\("daily_closing"\)/);
  assert.match(backend, /getCountedSnapshot\(summary, existingClosing, existingClosing \|\| countedSource\)/);
  assert.match(backend, /financialRefunds = returns.filter\(\(item\) => item.return_type === "refund"\)/);
  for (const form of [single, multi]) {
    assert.match(form, /<option value="stock_only">/);
    assert.doesNotMatch(form, /requestOnly && (?:!isRefund|outcome !== "refund")/);
  }
});
