"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {getEffectivePermissions}=require("../security/permissionCatalog");
const {defaultSparePartsPagePermissions}=require("../security/sparePartsPageCatalog");
const staff={id:999,role:"staff",workspace_code:"spare_parts",workspace_role:"staff"};
test("Sales Personnel defaults allow normal store work without management privileges",()=>{
 const base=getEffectivePermissions(staff);
 const pages=defaultSparePartsPagePermissions(staff,base);
 for(const id of ["dashboard","products","new_sale","sales_history","debts","online_orders","low_stock","purchases","notifications","help","bank_deposits","momo_accounts","returns"])assert.ok(pages.includes("page.spare_parts."+id+".view"),id);
 assert.ok(base.includes("spare_parts.sell"));
 const returns=fs.readFileSync(path.join(__dirname,"../routes/returnRoutes.js"),"utf8");
 assert.match(returns,/\["admin","manager"\]\.includes\(String\(req.user\?\.role/);
 for(const id of ["expenses","daily_closing","stock_transfers","reports","audit_accounting","users_settings","backup","user_permissions","security_centre","payroll"])assert.ok(!pages.includes("page.spare_parts."+id+".view"),id);
 for(const grant of ["spare_parts.manage","spare_parts.audit","users.manage","backup.restore","security.admin","notifications.manage"])assert.ok(!base.includes(grant),grant);
});
test("Sales Personnel frontend and backend page catalogs stay in sync",()=>{
 const src=fs.readFileSync(path.join(__dirname,"../../frontend/src/security/sparePartsPageAccess.js"),"utf8");
 const json=src.slice(src.indexOf("Object.freeze([")+14,src.indexOf("]);")+1);
 const pages=JSON.parse(json);
 assert.deepEqual(pages,require("../security/sparePartsPageCatalog").SPARE_PARTS_PAGES);
});
test("Staff purchase recording uses the dedicated page gate and settlement stays restricted",()=>{
 const source=fs.readFileSync(path.join(__dirname,"../routes/purchaseRoutes.js"),"utf8");
 assert.match(source,/requirePermission\("page\.spare_parts\.purchases\.view","spare_parts\.sell"\)/);
 assert.match(source,/router\.patch\(\s*"\/:id\/pay",\s*requireAuth,\s*requireRole\("admin", "manager"\)/);
 const frontend=fs.readFileSync(path.join(__dirname,"../../frontend/src/pages/PurchasesPage.jsx"),"utf8");
 assert.match(frontend,/canSettleSupplier && balance > 0/);
 assert.match(frontend,/canSettleSupplier && Number\(selectedPurchase.balance/);
});
