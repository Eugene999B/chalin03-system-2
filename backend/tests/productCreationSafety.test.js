const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const routeSource = fs.readFileSync(path.join(__dirname, "../routes/productRoutes.js"), "utf8");

function harness({ initial = [], readFailure = false, auditFailure = false, lockTimeout = false, releaseFailure = false } = {}) {
  const products = initial.map((p) => ({ ...p }));
  const adjustments = [];
  const audits = [];
  const counters = { commits: 0, rollbacks: 0, destroyed: 0, released: 0 };
  const locks = new Map();
  let nextId = Math.max(0, ...initial.map((p) => p.id)) + 1;
  function connection() {
    let pending = null;
    let lockKey = null;
    let committed = false;
    function unlock() {
      if (!lockKey) return;
      const key = lockKey;
      lockKey = null;
      const lock = locks.get(key);
      if (lock?.queue.length) lock.queue.shift()();
      else locks.delete(key);
    }
    const conn = {
      async beginTransaction() {
        assert.ok(lockKey, "branch lock must precede transaction");
        pending = { products: [], adjustments: [], audits: [] };
      },
      async commit() {
        assert.ok(pending);
        products.push(...pending.products);
        adjustments.push(...pending.adjustments);
        audits.push(...pending.audits);
        pending = null;
        committed = true;
        counters.commits++;
      },
      async rollback() {
        assert.ok(!committed, "must not roll back a committed transaction");
        pending = null;
        counters.rollbacks++;
      },
      release() {
        assert.equal(lockKey, null, "pool connection still owns a lock");
        counters.released++;
      },
      destroy() { unlock(); counters.destroyed++; },
      async query(sql, args = []) {
        if (sql.startsWith("SELECT GET_LOCK")) {
          if (lockTimeout) return [[{ acquired: 0 }]];
          const key = args[0];
          if (locks.has(key)) await new Promise((resolve) => locks.get(key).queue.push(resolve));
          else locks.set(key, { queue: [] });
          lockKey = key;
          return [[{ acquired: 1 }]];
        }
        if (sql.startsWith("SELECT RELEASE_LOCK")) {
          if (releaseFailure) throw new Error("simulated lock release failure");
          unlock();
          return [[{ released: 1 }]];
        }
        assert.ok(!committed, "no product read or write is allowed after commit");
        assert.ok(pending, "product reads and writes must be inside the create transaction");
        if (sql.includes("SELECT id FROM products")) {
          const [branch, name, size, barcode] = args;
          const norm = (v) => String(v ?? "").trim().toLowerCase();
          return [products.filter((p) => p.branch_id === branch && p.is_active &&
            norm(p.name) === norm(name) && norm(p.size) === norm(size) &&
            (barcode == null || !norm(p.barcode) || norm(p.barcode) === norm(barcode))
          ).map((p) => ({ id: p.id }))];
        }
        if (sql.includes("INSERT INTO products")) {
          const [branch_id, name, size, category, cost_price, selling_price, quantity, low_stock_threshold, barcode, image_url, created_by] = args;
          if (barcode && products.some((p) => p.branch_id === branch_id && p.barcode === barcode)) {
            const error = new Error("duplicate barcode");
            error.code = "ER_DUP_ENTRY";
            throw error;
          }
          const row = { id: nextId++, branch_id, name, size, category, cost_price, selling_price, quantity, low_stock_threshold, barcode, image_url, created_by, is_active: true };
          pending.products.push(row);
          return [{ insertId: row.id }];
        }
        if (sql.includes("INSERT INTO stock_adjustments")) {
          pending.adjustments.push({ product_id: args[1], quantity: args[3] });
          return [{ insertId: 1 }];
        }
        if (sql.includes("SELECT * FROM products")) {
          if (readFailure) throw new Error("simulated product read failure");
          return [pending.products.filter((p) => p.id === args[0] && p.branch_id === args[1])];
        }
        throw new Error("Unexpected SQL: " + sql);
      },
      async audit(event) {
        if (auditFailure) throw new Error("simulated audit failure");
        pending.audits.push({ action: event.action, entityId: event.entityId });
      },
    };
    return conn;
  }

  const router = {};
  let create;
  for (const method of ["get", "post", "put", "patch", "delete"]) {
    router[method] = (route, ...handlers) => {
      if (method === "post" && route === "/") create = handlers.at(-1);
    };
  }
  const middleware = () => {};
  const noopFactory = () => middleware;
  const pool = { getConnection: async () => connection(), query: async () => { throw new Error("unexpected pool query"); } };
  function mockRequire(name) {
    switch (name) {
      case "express": return { Router: () => router };
      case "../config/db": return { pool };
      case "../middleware/authMiddleware": return { requireAuth: middleware };
      case "../middleware/roleMiddleware": return { requireRole: noopFactory };
      case "../middleware/requestValidationMiddleware": return { validateRequest: noopFactory };
      case "../services/storeApprovalService": return { storeOperator: noopFactory, storeEndpoint: noopFactory };
      case "../services/auditTrailService": return { writeAuditEvent: (event) => event.connection.audit(event) };
      case "../services/stockMovementService": return { MOVEMENT_TYPES: { OPENING_BALANCE: "opening_balance" } };
      case "../services/priceChangeStakeholderSms": return { notifyPriceChange: () => { throw new Error("creation must not invoke update-only SMS"); } };
      default: return {};
    }
  }
  vm.runInNewContext(routeSource, { require: mockRequire, module: { exports: {} }, console: { error() {}, warn() {} } });
  assert.equal(typeof create, "function");
  async function submit(overrides = {}, branch = 1) {
    const req = { user: { id: 16, branch_id: branch }, body: { name: "Track Guard JCB", size: "JCB", category: "Guard", cost_price: 650, selling_price: 750, quantity: 5, low_stock_threshold: 1, ...overrides } };
    const res = { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { assert.equal(this.body, null, "duplicate response"); this.body = body; return this; } };
    await create(req, res);
    return res;
  }
  return { submit, products, adjustments, audits, counters };
}

test("new product commits exactly one opening balance and returns 201", async () => {
  const h = harness();
  const result = await h.submit();
  assert.equal(result.code, 201);
  assert.equal(result.body.product.name, "Track Guard JCB");
  assert.equal(h.products.length, 1);
  assert.equal(h.adjustments.length, 1);
  assert.equal(h.adjustments[0].quantity, 5);
  assert.equal(h.audits.length, 1);
  assert.equal(h.counters.commits, 1);
  assert.equal(h.counters.rollbacks, 0);
  assert.equal(h.counters.released, 1);
});

test("24 concurrent requests create one product, one opening balance and one audit event", async () => {
  const h = harness();
  const results = await Promise.all(Array.from({ length: 24 }, () => h.submit()));
  assert.equal(results.filter((r) => r.code === 201).length, 1);
  assert.equal(results.filter((r) => r.code === 409 && r.body.code === "DUPLICATE_PRODUCT").length, 23);
  assert.equal(h.products.length, 1);
  assert.equal(h.adjustments.length, 1);
  assert.equal(h.audits.length, 1);
  assert.equal(h.counters.commits, 1);
});

test("existing unbarcoded product cannot be recreated with changed case, price or category", async () => {
  const h = harness({ initial: [{ id: 739, branch_id: 1, name: "Track Guard JCB", size: "JCB", category: "Guard", barcode: null, quantity: 5, is_active: true }] });
  const result = await h.submit({ name: " track guard jcb ", size: "jcb", category: "GUARD", cost_price: 700, quantity: 20, barcode: "NEW-BARCODE" });
  assert.equal(result.code, 409);
  assert.equal(result.body.existing_product_id, 739);
  assert.equal(h.products.length, 1);
  assert.equal(h.adjustments.length, 0);
  assert.equal(h.audits.length, 0);
});

test("distinct branches, sizes and distinct nonempty barcodes can create legitimate variants", async () => {
  const h = harness();
  assert.equal((await h.submit({ barcode: "A-1" })).code, 201);
  assert.equal((await h.submit({ barcode: "B-1" })).code, 201);
  assert.equal((await h.submit()).code, 409);
  assert.equal((await h.submit({ size: "JCB-Large" })).code, 201);
  assert.equal((await h.submit({}, 2)).code, 201);
  assert.equal(h.products.length, 4);
});

test("database barcode uniqueness still returns conflict without side effects", async () => {
  const h = harness();
  assert.equal((await h.submit({ barcode: "A-1" })).code, 201);
  const response = await h.submit({ name: "Distinct part", barcode: "A-1" });
  assert.equal(response.code, 409);
  assert.equal(h.products.length, 1);
  assert.equal(h.adjustments.length, 1);
});

test("stock read failure rolls back product, opening balance, and audit before returning error", async () => {
  const h = harness({ readFailure: true });
  assert.equal((await h.submit()).code, 500);
  assert.equal(h.products.length, 0);
  assert.equal(h.adjustments.length, 0);
  assert.equal(h.audits.length, 0);
  assert.equal(h.counters.commits, 0);
  assert.equal(h.counters.rollbacks, 1);
  assert.equal(h.counters.released, 1);
});

test("audit failure rolls back product and opening stock", async () => {
  const h = harness({ auditFailure: true });
  assert.equal((await h.submit()).code, 500);
  assert.equal(h.products.length, 0);
  assert.equal(h.adjustments.length, 0);
  assert.equal(h.counters.commits, 0);
});

test("lock timeout is fail-closed, and no product or stock is persisted", async () => {
  const h = harness({ lockTimeout: true });
  assert.equal((await h.submit()).code, 503);
  assert.equal(h.products.length, 0);
  assert.equal(h.adjustments.length, 0);
  assert.equal(h.counters.commits, 0);
  assert.equal(h.counters.released, 1);
});

test("lock cleanup failure destroys the connection and does not turn a committed creation into an error", async () => {
  const h = harness({ releaseFailure: true });
  assert.equal((await h.submit()).code, 201);
  assert.equal(h.products.length, 1);
  assert.equal(h.counters.destroyed, 1);
  assert.equal(h.counters.released, 0);
});

test("zero opening quantity creates a product and audit without a movement", async () => {
  const h = harness();
  assert.equal((await h.submit({ quantity: 0 })).code, 201);
  assert.equal(h.products.length, 1);
  assert.equal(h.adjustments.length, 0);
  assert.equal(h.audits.length, 1);
});
