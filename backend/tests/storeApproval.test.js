"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { pool } = require("../config/db");
// Match the production preload sequence rather than testing only the raw routes.
require("../services/operationalApprovalBootstrap");
require("../services/stockLedgerSummaryBootstrap");
const { roleDefaultPermissions } = require("../services/permissionOverrideService");
const { MANAGER_KINDS, managerCanReviewRequest } = require("../services/operationalReviewerPolicy");
const {
  storeOperator, canPostDirectly, executeStoreRequest, completeStoreWrite,
} = require("../services/storeApprovalService");
const { recordExpense } = require("../routes/expenseRoutes");
const { recordPurchase } = require("../routes/purchaseRoutes");
const { recordStockMovement } = require("../routes/productRoutes");
const { recordClosing } = require("../routes/dailyClosingRoutes");

function operator(role) {
  const user = { id: 93, branch_id: 7, role, workspace_code: "spare_parts" };
  user.effective_permissions = roleDefaultPermissions(user);
  return { user };
}

test("staff entry permissions never imply review authority or direct posting", () => {
  for (const kind of ["stock_movement", "expense_create", "purchase_create", "daily_closing"]) {
    const staff = operator("staff");
    const allowed = req => storeOperator(kind)(req, { status: code => ({ json: () => code }) }, () => 200);
    assert.equal(allowed(staff), 200);
    staff.user.effective_permissions = ["spare_parts.sell"];
    assert.equal(allowed(staff), 403);
    const request = { approval_kind: kind, requested_by: 93, requested_by_role: "staff" };
    for (const role of ["auditor", "cashier", "staff"]) {
      assert.equal(canPostDirectly(operator(role)), false);
      assert.equal(managerCanReviewRequest(role, 17, request), false);
    }
    for (const role of ["admin", "manager"]) {
      assert.equal(canPostDirectly(operator(role)), true);
      assert.equal(managerCanReviewRequest(role, 17, request), true);
    }
    assert.equal(managerCanReviewRequest("manager", 93, request), false);
    assert.equal(managerCanReviewRequest("manager", 17, { ...request, requested_by_role: "manager" }), false);
  }
  for (const restricted of ["sale_void", "sale_edit", "product_delete"]) {
    assert.equal(MANAGER_KINDS.has(restricted), false);
  }
});

test("submission saves only approval evidence, even with injected reviewer fields", async t => {
  const statements = [];
  const connection = {
    beginTransaction: async () => {}, rollback: async () => {}, release() {},
    commit: async () => statements.push("COMMIT"),
    async query(sql, params) {
      statements.push(sql);
      if (/FROM branches/.test(sql)) return [[{ id: 7 }]];
      if (/FROM products/.test(sql)) return [[{ id: 5, name: "Sample part", branch_id: 7 }]];
      if (/AS ready/.test(sql)) return [[{ ready: 6 }]];
      if (/INSERT INTO audit_unlock_requests/.test(sql)) {
        assert.equal(params[0], 7);
        assert.equal(params[5], 93);
        assert.equal(params[6], expectedKind);
        assert.ok(!params[10].includes("approved_by"));
        return [{ insertId: 88 }];
      }
      if (/INSERT INTO notifications/.test(sql)) return [{ insertId: 7 }];
      return [[]];
    },
  };
  t.mock.method(pool, "getConnection", async () => connection);
  let expectedKind;
  const date = "2026-01-01";
  for (const [kind, action, values] of [
    ["stock_movement", recordStockMovement, {product_id:5,adjustment_type:"increase",quantity:2,movement_date:date,reason:"Found stock",movement_type:"correction_increase"}],
    ["expense_create", recordExpense, { category: "Delivery", expense_date: date, amount: 10,
      payment_method: "cash", funding_source: "today_sales_receipts", affects_daily_closing: true }],
    ["purchase_create", recordPurchase, { purchase_date: date, amount_paid: 3,
      items: [{ product_id: 5, cost_price: 10, quantity: 2 }] }],
    ["daily_closing", recordClosing, { closing_date: date, counted_confirmed: true, notes: "Test",
      cash_counted: 10, momo_counted: 0, bank_counted: 0, other_counted: 0 }],
  ]) {
    statements.length = 0;
    expectedKind = kind;
    const result = await action({
      ...operator("staff"), validated: { body: values, params:{id:5} },
      body: { ...values, approved_by: 1, storeClaim: { reviewer: { id: 1 } } },
    });
    assert.equal(result.statusCode, 202, result.body.message);
    assert.equal(result.body.request.id, 88);
    assert.equal(result.body.pending_approval, true);
    assert.equal(statements.at(-1), "COMMIT");
    assert.equal(statements.filter(sql => /INSERT INTO notifications/.test(sql)).length, 2);
    assert.ok(!statements.some(sql =>
      /INSERT INTO (stock_adjustments|expenses|purchases|purchase_items|purchase_payments|daily_closings|daily_closing_revisions)|UPDATE products/i.test(sql)));
  }
});

test("altered claims and second execution attempts cannot post", async () => {
  const claim = { request: { id: 5, approval_kind: "expense_create", approval_payload: { amount: 50 },
    approval_payload_hash: "invalid" }, reviewer: { id: 9 } };
  await assert.rejects(executeStoreRequest(claim), /could not be verified/);
  const connection = {
    query: async (sql, values) => {
      assert.match(sql, /execution_status = 'executing'/);
      assert.deepEqual(values.slice(1), [5, 9]);
      return [{ affectedRows: 0 }];
    },
  };
  await assert.rejects(completeStoreWrite(connection, { storeClaim: claim }, 22), /already processed/);
});

test("approved stock movements post once and changed stock requires a fresh request", async t => {
  const {hashPayload}=require("../services/operationalApprovalService");
  const crypto=require("node:crypto");
  const body={product_id:5,product_name:"Part",adjustment_type:"increase",movement_type:"correction_increase",
    quantity:2,reason:"Found stock",movement_date:"2026-12-16",expected_quantity:10};
  let stock=10,posts=0,done=false;
  const request={id:12,entity_id:5,branch_id:7,requested_by:93,requested_by_role:"staff",reviewed_by:9,
    approval_kind:"stock_movement",status:"approved",execution_status:"executing",
    approval_payload:body,approval_payload_json:JSON.stringify(body),approval_payload_hash:hashPayload(body),
    execution_token_hash:crypto.createHash("sha256").update("test-token").digest("hex")};
  const claim={request,reviewer:{id:9,role:"manager"},executionToken:"test-token"};
  const connection={beginTransaction:async()=>{},commit:async()=>{},rollback:async()=>{},release(){},
    async query(sql,args){
      if(sql.includes("FROM branches"))return [[{id:7}]];
      if(sql.includes("FROM audit_unlock_requests"))return [[{...request,execution_status:done?"executed":"executing"}]];
      if(sql.includes("FROM users"))return [[{id:93,username:"seller",role:"staff",is_active:1,default_branch_id:7},{id:9,username:"manager",role:"manager",is_active:1,default_branch_id:7}]];
      if(sql.includes("FROM products"))return [[{id:5,name:"Part",quantity:stock,cost_price:3}]];
      if(sql.includes("UPDATE products")){stock=args[0];posts++;}
      if(sql.includes("UPDATE audit_unlock_requests")){done=true;return [{affectedRows:1}];}
      if(sql.includes("INSERT INTO stock_adjustments"))return [{insertId:55}];
      return [[],[]];
    }};
  t.mock.method(pool,"getConnection",async()=>connection);
  t.mock.method(pool,"query",async()=>[[{id:5,quantity:stock}]]);
  const result=await executeStoreRequest(claim);assert.equal(result.new_quantity,12);assert.equal(posts,1);assert.equal(done,true);
  await assert.rejects(executeStoreRequest(claim));assert.equal(posts,1);
  done=false;stock=14;
  await assert.rejects(executeStoreRequest(claim),/Stock changed/);assert.equal(posts,1);
  const allowed=req=>storeOperator("stock_movement")(req,{status:c=>({json:()=>c})},()=>200);
  assert.equal(allowed(operator("staff")),200);
  assert.equal(allowed(operator("cashier")),403);
  assert.equal(allowed(operator("auditor")),403);
});
