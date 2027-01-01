const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const middleware = fs.readFileSync(
  path.join(root, "middleware/creditReturnDebtReconciliationMiddleware.js"),
  "utf8"
);
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

function compact(value) {
  return String(value).replace(/\s+/g, " ");
}

test("returned credit value reduces debt exactly once without double-refunding", () => {
  assert.match(middleware, /returnedValue\s*-\s*refundedValue/);
  assert.match(middleware, /Math\.min\(unappliedCredit, oldBalance\)/);
  assert.match(middleware, /Math\.max\(\s*Number\(debt\.amount_paid/);
  assert.match(
    middleware,
    /GREATEST\(COALESCE\(balance, 0\) - \?, 0\)/
  );
  assert.match(middleware, /\[CreditReturn:\$\{returnRow\.id\}\]/);
  assert.match(middleware, /marker\.details LIKE CONCAT/);
});

test("existing returned-credit sales are reconciled transactionally and audited", () => {
  assert.match(middleware, /GET_LOCK/);
  assert.match(middleware, /beginTransaction\(\)/);
  assert.match(middleware, /FOR UPDATE/);
  assert.match(middleware, /connection\.commit\(\)/);
  assert.match(middleware, /connection\.rollback\(\)/);
  assert.match(middleware, /APPLY_CREDIT_RETURN_TO_DEBT/);
  assert.doesNotMatch(middleware, /DELETE\s+FROM\s+(debts|debt_payments|returns|sales)/i);
});

test("all debt-facing Spare Parts routes reconcile before reading or collecting", () => {
  const source = compact(server);
  assert.match(
    source,
    /"\/api\/debts", requireAuth, sparePartsBoundary, reconcileCreditReturnDebts, debtRoutes/
  );
  assert.match(
    source,
    /"\/api\/debt-customers", requireAuth, sparePartsBoundary, reconcileCreditReturnDebts, customerDebtConsolidationRoutes/
  );
  assert.match(
    source,
    /"\/api\/customer-debt-reports", requireAuth, sparePartsBoundary, reconcileCreditReturnDebts, customerDebtReportRoutes/
  );
  assert.match(
    source,
    /"\/api\/customer-statements", requireAuth, sparePartsBoundary, reconcileCreditReturnDebts, customerStatementRoutes/
  );
});

test("read screens remain available while financial writes fail closed on reconciliation error", () => {
  assert.match(middleware, /\["POST", "PUT", "PATCH", "DELETE"\]/);
  assert.match(middleware, /CREDIT_RETURN_DEBT_RECONCILIATION_FAILED/);
  assert.match(middleware, /warning: "reconciliation_failed"/);
});


test("unpaid GHS 4,000 goods-only return clears debt but never pays out money; replay is harmless", async () => {
  const { applyReturnToDebts } = require("../middleware/creditReturnDebtReconciliationMiddleware");
  let debt = {id: 8, sale_id: 2, amount_owed: 4000, amount_paid: 0, balance: 4000, status: "unpaid"};
  let saleBalance = 4000, marker = false, cashWrites = 0;
  const connection = {async query(sql, params) {
    if (/SELECT id FROM sales/.test(sql)) return [[{id: 2}]];
    if (/SELECT id FROM activity_log/.test(sql)) return [marker ? [{id: 1}] : []];
    if (/FROM debts/.test(sql)) return [[{...debt}]];
    if (/UPDATE debts/.test(sql)) { debt = {...debt, amount_owed: params[0], balance: params[1], status: params[2]}; return [{}]; }
    if (/UPDATE sales/.test(sql)) { saleBalance -= params[0]; return [{}]; }
    if (/INSERT INTO activity_log/.test(sql)) { marker = true; assert.match(params[3], /financial refund GHS 0.00/); return [{}]; }
    cashWrites++; return [[]];
  }};
  const row = {id: 31, sale_id: 2, branch_id: 1, return_type: "stock_only", refund_amount: 0, quantity: 1,
    subtotal: "4000.00", discount_amount: "0.00", tax_amount: "0.00", total: "4000.00",
    historical_item_gross: "4000.00", sold_quantity: 1};
  const result = await applyReturnToDebts(connection, row);
  assert.equal(result.returnedValue, 4000);
  assert.equal(result.debtReduction, 4000);
  assert.equal(result.refundedValue, 0);
  assert.equal(debt.balance, 0);
  assert.equal(debt.amount_owed, 0);
  assert.equal(debt.status, "paid");
  assert.equal(saleBalance, 0);
  assert.equal(cashWrites, 0);
  assert.equal((await applyReturnToDebts(connection, row)).alreadyApplied, true);
  assert.equal(saleBalance, 0);
});

test("legacy returns use original discounted and taxed receipt value, not catalogue price", async () => {
  const { applyReturnToDebts } = require("../middleware/creditReturnDebtReconciliationMiddleware");
  const connection = {async query(sql, params) {
    if (/SELECT id FROM activity_log/.test(sql)) return [[]];
    if (/FROM debts/.test(sql)) return [[{id: 8, amount_owed: 190, amount_paid: 0, balance: 190}]];
    if (/UPDATE debts/.test(sql)) assert.deepEqual(params.slice(0,3), [95,95,"partial"]);
    return [[]];
  }};
  const result = await applyReturnToDebts(connection, {id: 32, branch_id: 1, sale_id: 3, return_type: "stock_only",
    refund_amount: 0, quantity: 1, sold_quantity: 2, historical_item_gross: "200.00", subtotal: "200.00",
    discount_amount: "20.00", tax_amount: "10.00", total: "190.00", unit_price: 150});
  assert.equal(result.returnedValue, 95);
  assert.equal(result.debtReduction, 95);
  assert.equal(result.refundedValue, 0);
});
