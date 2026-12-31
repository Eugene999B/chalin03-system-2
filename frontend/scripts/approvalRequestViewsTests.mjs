import assert from "node:assert/strict";
import fs from "node:fs";
import { closingBusinessDate, fallbackApprovalView, startApprovalRequestPolling } from "../src/utils/approvalRequestViews.js";

const today = "2026-12-17", older = "2026-12-08", now = new Date(today + "T20:15:00Z");
const item = (id, date, state, kind="daily_closing")=>({id, approval_kind:kind,execution_status:state,
  created_at:"2026-12-17T16:50:31Z",approval_payload:{closing_date:date}});
const requests = [
  item(1,older,"pending"), item(2,today,"executed"), item(3,today,"pending"),
  item(4,older,"executed"), item(5,older,"failed"), item(6,older,"rejected"),
  item(7,older,"expired"), item(8,older,"pending","return_refund"), item(9,"","pending"),
  item(10,today,"failed"),
];
const payload = {requests};
const load = (section,page=1)=>fallbackApprovalView(payload,section,page,now);
assert.deepEqual(load("today").requests.map(x=>x.id),[10,3,2]);
assert.deepEqual(load("backlog").requests.map(x=>x.id),[1,9]);
assert.deepEqual(load("approved").requests.map(x=>x.id),[2,4]);
assert.deepEqual(load("issues").requests.map(x=>x.id),[10,7,6,5]);
assert.deepEqual(load("other").requests.map(x=>x.id),[8]);
assert.equal(load("today").request_views.other_attention,1);
assert.equal(load("today").summary.pending,4);
assert.equal(closingBusinessDate(item(11,"2026-02-31","pending")),"");
assert.equal(fallbackApprovalView(payload,"today",1,new Date("2026-12-18T00:00:00Z")).requests.length,0);
const history=Array.from({length:58},(_,i)=>item(i+1,older,"pending"));
const page=fallbackApprovalView({requests:history},"backlog",3,now);
assert.equal(page.request_view.total_pages,3);
assert.equal(page.requests.length,8);
assert.equal(history[0].id,1);
const launcher=fs.readFileSync(new URL("../src/components/OperationalApprovalLauncher.jsx",import.meta.url),"utf8");
assert.match(launcher,/params: \{ view: selection.key, page: selection.page \}/);
assert.match(launcher,/aria-pressed=\{requestView === key\}/);
assert.match(launcher,/request_view\?\.key === selection.key/);
assert.match(launcher,/const pendingCount = Number\(summary.pending/);
assert.match(launcher,/Submitted: \{formatBusinessDateTime\(request.created_at\)\}/);
assert.match(launcher,/selectApprovalView\("other"\)/);
assert.match(launcher,/canReviewRequest\(request\)/);
console.log("Closing approval business date, separate queues, pagination and cross-module approval contracts passed.");

assert.match(launcher,/const stopPolling = startApprovalRequestPolling\(refresh\)/);
assert.match(launcher,/window\.addEventListener\("store-request-submitted", refresh\)/);
assert.match(launcher,/stopPolling\(\)/);

class FakeWindow extends EventTarget {
  setInterval(callback, ms) {
    this.callback = callback;
    this.intervalMs = ms;
    return 1;
  }
  clearInterval(id) {
    assert.equal(id, 1);
    this.callback = null;
  }
}
const fakeWindow = new FakeWindow();
const fakeDocument = new EventTarget();
fakeDocument.hidden = false;
let tick = 10000;
let refreshCount = 0;
const stopPolling = startApprovalRequestPolling(() => { refreshCount++; }, {
  browserWindow: fakeWindow,
  visibilityDocument: fakeDocument,
  now: () => tick,
});
assert.equal(fakeWindow.intervalMs, 45000);
fakeWindow.callback();
assert.equal(refreshCount, 1);
fakeDocument.hidden = true;
fakeDocument.dispatchEvent(new Event("visibilitychange"));
fakeWindow.callback();
fakeWindow.dispatchEvent(new Event("focus"));
assert.equal(refreshCount, 1, "hidden tabs must not poll or refresh on focus");
fakeDocument.hidden = false;
fakeDocument.dispatchEvent(new Event("visibilitychange"));
assert.equal(refreshCount, 2, "foreground transition refreshes immediately");
fakeWindow.dispatchEvent(new Event("focus"));
assert.equal(refreshCount, 2, "paired focus and visibility events do not duplicate refresh");
tick += 45000;
fakeWindow.callback();
assert.equal(refreshCount, 3, "visible polling retains the 45s cadence");
fakeWindow.dispatchEvent(new Event("focus"));
assert.equal(refreshCount, 4, "refocus refreshes immediately even without visibility change");
fakeDocument.hidden = true;
fakeDocument.dispatchEvent(new Event("visibilitychange"));
fakeDocument.hidden = false;
fakeDocument.dispatchEvent(new Event("visibilitychange"));
assert.equal(refreshCount, 5, "a new visibility cycle refreshes even within one second");
stopPolling();
assert.equal(fakeWindow.callback, null);
tick += 5000;
fakeWindow.dispatchEvent(new Event("focus"));
fakeDocument.dispatchEvent(new Event("visibilitychange"));
assert.equal(refreshCount, 5, "cleanup removes polling and foreground listeners");
console.log("Approval polling hidden-tab, foreground and cleanup checks passed.");
