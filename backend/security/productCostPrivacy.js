"use strict";

// Verified global administrators and managers may read product acquisition prices.
// Delegated workspace roles and client-supplied flags never grant this access.
// Editing an existing acquisition price remains administrator-only.
const installed = Symbol("productCostPrivacy");
const hiddenMessage = "Confidential product cost information is restricted to administrators.";
const canViewProductCost = user => ["admin","manager"].includes(user?.role);
const canEditProductCost = user => user?.role === "admin";
const normalized = key => String(key).replace(/[^a-z0-9]/gi, "").toLowerCase();
const sensitive = key => /cost|profit|margin|markup|cogs|purchaseprice|acquisitionprice|inventoryvalue|stockvalue|grossexposure/i.test(normalized(key)) &&
  // Retail/selling prices are operational information, not acquisition costs.
  !/^(?:sellingprice|sellingstockvalue|stocksellingvalue|retailstockvalue|sellinginventoryvalue)$/.test(normalized(key));
const costText = /\b(?:cost(?:\s+price)?|profit|margin|markup|cogs|gross exposure|valuation)\b/i;
const numberText = /\d/;
const contextKeys = /^(?:action|actiontype|approvalkind|sourcetype|notificationtype|entitytype|type|event|category|operation|reference|source|movementtype)$/;
const confidentialContext = /product.{0,15}price|price.{0,15}change|purchase(?:_| |$)|stock.{0,10}valuation|stock.{0,10}cost/i;
const narrative = /^(?:message|details|description|requestedaction|reason|notes|explanation|action|summary|title|warning|findings|text|body|smsmessage|content)$/;
const purchaseMoney = /^(?:lineamount|linetotal|totalamount|amountpaid|balance|totalpurchases|totalpaid|totalbalance|purchaseamount|payments|amount|subtotal|taxamount|discountamount|total|outstandingamount|supplierbalance|paymentamount|approvalamount|purchasevalue|totalpurchaseamount|amountdue)$/;
const labelKeys = /^(?:metric|label|title|topic|name|heading)$/;
const valueKeys = /^(?:value|values|amount|total|points|data|series|change|percentage|percent|count|number|explanation|detail|description|action)$/;
const plainObject = value => value !== null && typeof value === "object" &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
function redactProductCost(value, options = {}) {
  const purchase = options.purchase === true;
  const confidential = options.confidential === true;
  if (Array.isArray(value)) return value.map(item => redactProductCost(item, options));
  if (typeof value === "string") {
    return (costText.test(value) && numberText.test(value)) ? hiddenMessage : value;
  }
  // Preserve dates, buffers and other non-JSON records. MySQL row objects
  // can have a driver-specific prototype, so also accept its row packets.
  if (!plainObject(value) && value?.constructor?.name !== "RowDataPacket") return value;
  const entries = Object.entries(value);
  const purchaseRecord = purchase || entries.some(([key, item]) =>
    /^(?:purchaseid|purchasedate|purchaseitems|purchasepayments)$/.test(normalized(key)) ||
    (contextKeys.test(normalized(key)) && typeof item === "string" && /purchase(?:_| |$)/i.test(item)));
  const confidentialRecord = confidential || purchaseRecord || entries.some(([key, item]) =>
    contextKeys.test(normalized(key)) && typeof item === "string" && confidentialContext.test(item));
  const costMetric = entries.some(([key, item]) =>
    labelKeys.test(normalized(key)) && typeof item === "string" && costText.test(item));
  const result = {};
  for (const [key, item] of entries) {
    const name = normalized(key);
    if (/^(?:approvalpayloadhash|executiontokenhash)$/.test(name) || sensitive(name) || (purchaseRecord && purchaseMoney.test(name)) ||
        (costMetric && valueKeys.test(name))) continue;
    if (typeof item === "string") {
      if (/^[\s]*[\[{]/.test(item)) {
        try {
          const parsed = JSON.parse(item);
          result[key] = JSON.stringify(redactProductCost(parsed, { purchase: purchaseRecord, confidential: confidentialRecord }));
          continue;
        } catch { /* a normal text value */ }
      }
      if ((confidentialRecord && narrative.test(name) && /\d/.test(item) && numberText.test(item)) ||
          (costText.test(item) && numberText.test(item))) {
        result[key] = hiddenMessage;
        continue;
      }
    }
    result[key] = redactProductCost(item, { purchase: purchaseRecord, confidential: confidentialRecord });
  }
  return result;
}
function requestPath(req) {
  const path = String(req.originalUrl || req.url || "").split("?")[0];
  try { return decodeURIComponent(path).replace(/\/+$/, "").toLowerCase(); }
  catch { return path.replace(/\/+$/, "").toLowerCase(); }
}
const safeExports = new Set(["products","low-stock","stock-adjustments","debt-payments","daily-closings","customer-statement","discount-audit","sales","debts","expenses","returns","stock-transfers"]);
function restrictedProductCostRoute(req) {
  if (canEditProductCost(req.user)) return false;
  const managerCanRead=canViewProductCost(req.user);
  // Managers can view reports, not change an existing acquisition price.
  const path = requestPath(req);
  const method = String(req.method || "GET").toUpperCase();
  if (/^\/api\/exports(?:\/|$)/.test(path)) {
    const slug = path.slice("/api/exports/".length);
    if (!safeExports.has(slug)) return true;
  }
  // Allow managers to download the blind-count financial report, but keep
  // unrelated administrative exports and backups administrator-only.
  if (/^\/api\/(?:reports\/product-scope|accounting-intelligence)(?:\/|$)/.test(path) ||
      (!managerCanRead && /^\/api\/spare-parts\/stock-counts\/[^/]+\/export(?:\/|$)/.test(path) &&
        !["quantity-csv","quantity-pdf","quantity-docx","quantity-xlsx"].includes(req.query?.format)) ||
      (/^\/api\/backups(?:\/|$)/.test(path) && /download|export|restore|stream/.test(path))) return true;
  // New product creation accepts cost input. Existing product edits preserve
  // the original cost unless an administrator explicitly changes it.
  if (/^\/api\/products\/[^/]+(?:\/price-change-request)?$/.test(path) &&
      ["PUT","PATCH","POST"].includes(method) &&
      Object.prototype.hasOwnProperty.call(req.body || {}, "cost_price")) return true;
  if (/^\/api\/products\/[^/]+\/restock$/.test(path) &&
      [true,"true",1,"1"].includes(req.body?.update_cost_price)) return true;
  if (/^\/api\/purchases\/[^/]+\/(?:payments?|pay)(?:\/|$)/.test(path) && method !== "GET") return true;
  return false;
}
function installProductCostPrivacy(req, res) {
  if (res[installed]) return;
  const path = requestPath(req);
  // The global product-cost aliases are also protected for shared approval,
  // audit and notification objects; unrelated business workspaces stay intact.
  const spareParts = String(req.user?.workspace_code || req.user?.primary_workspace_code || "").toLowerCase() === "spare_parts" ||
    /^\/api\/(?:products|purchases|sales|returns|reports|exports|spare-parts|notifications|sms|team-sms\/spare-parts|activity-log|audit-signoffs|audit-unlock-requests|operational-approvals|shared-control|accounting-intelligence|daily-closing|receipts|stock-transfers)(?:\/|$)/.test(path);
  if (!spareParts) return;
  res.setHeader("Cache-Control", "private, no-store");
  if (canViewProductCost(req.user)) return;
  res[installed] = true;
  const json = res.json;
  const purchase = /^\/api\/purchases(?:\/|$)/.test(path);
  const blindCount = /^\/api\/spare-parts\/stock-counts(?:\/|$)/.test(path);
  res.json = function costPrivateJson(body) {
    const redacted = redactProductCost(body, { purchase });
    // Analysis charts, monetary rankings and prose may encode cost in generic values.
    // Retain per-item quantities and the operational count workflow.
    if (blindCount && redacted?.analysis) delete redacted.analysis;
    return json.call(this, redacted);
  };
}
module.exports = { canViewProductCost, redactProductCost, restrictedProductCostRoute, installProductCostPrivacy, hiddenMessage };


