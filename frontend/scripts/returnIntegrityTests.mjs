import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const read = (path) => readFileSync(join(root, path), "utf8");
const page = read("src/pages/ReturnsPage.jsx");
const panel = read("src/components/MultiItemReturnPanel.jsx");
const accounting = read("src/pages/AdvancedAccountingIntelligencePage.jsx");

assert.match(page, /loadSaleItems\(selectedSaleId\), loadSales\(\)/);
assert.match(panel, /active_refund_request_count/);
assert.match(panel, /pending_return_quantity/);
assert.match(panel, /active_refund_request_codes/);
assert.match(panel, /Pending approval/);
assert.match(accounting, /title: "Refunds"/);
assert.match(accounting, /Net After Refunds Before Stock Cost/);

assert.match(page, /refundQuote/);
assert.match(page, /refund-quote/);
assert.match(page, /maximum_refund/);
assert.match(page, /quoteMatches/);
assert.match(page, /refundQuoteError/);
assert.doesNotMatch(page, /refundAmount - historicalGrossEstimate/);
assert.match(panel, /refundQuotes/);
assert.match(panel, /quoteKey/);
assert.match(panel, /verifiedQuote/);
assert.match(panel, /maximum_refund/);
assert.match(panel, /amount_collected_available/);
assert.match(panel, /not automatically rolled back/);
assert.doesNotMatch(panel, /const maximum =\s*line\.unit_price \* quantity/);

// Regression: return is the workflow; a money-back outcome is a separate explicit choice.
const layout = read("src/components/Layout.jsx");
const approvals = read("src/components/OperationalApprovalLauncher.jsx");
assert.match(layout, /title: "Returns", description: "Record returned goods and submit the outcome for approval", path: "\/returns"/);
assert.doesNotMatch(layout, /title: "Refund Requests"/);
assert.match(approvals, /return_refund: "Customer Return"/);
assert.match(approvals, /Approve Return/);
assert.doesNotMatch(approvals, /Confirm Refund/);
assert.match(page, /return_type: "stock_only",/);
assert.match(panel, /const \[outcome, setOutcome\] =\s*useState\("stock_only"\)/);
for (const form of [page, panel]) {
  assert.match(form, /Was any money paid back to the customer\?/);
  assert.match(form, /Goods returned — customer took no money/);
  assert.match(form, /Goods returned — customer took money back/);
  assert.match(form, /Cash \(customer took cash\)/);
  assert.match(form, /Submit Return for Approval/);
  assert.match(form, /Use maximum/);
  assert.doesNotMatch(form, /Send Refund for Approval|Record Refund Now|Refund Request\$/);
}
assert.match(panel, /refund_amount: "",/);
assert.doesNotMatch(panel, /refund_amount: Number\(quote.maximum_refund\).toFixed/);
assert.match(panel, /refundTotal - collectedAvailable > 0.009/);
console.log("Returns integrity frontend contract passed.");
