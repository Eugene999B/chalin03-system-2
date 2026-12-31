export const APPROVAL_VIEW_LABELS = {
  today: "Today's closings",
  backlog: "Earlier closings waiting",
  approved: "Approved closings",
  issues: "Failed / rejected closings",
  other: "Other approvals",
};

const waiting = new Set(["pending", "executing"]);
const attention = new Set(["pending", "failed"]);

export function closingBusinessDate(request) {
  const date = request?.approval_payload?.closing_date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const day = new Date(date + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date ? date : "";
}

// Also supports a briefly mixed frontend/backend deployment. Never fall back
// to the creation date of a historical closing.
export function fallbackApprovalView(payload, view, requestedPage = 1, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const all = Array.isArray(payload?.requests) ? payload.requests : [];
  const closings = all.filter(request => request.approval_kind === "daily_closing");
  const sections = {
    today: closings.filter(request => closingBusinessDate(request) === today),
    backlog: closings.filter(request => closingBusinessDate(request) !== today && waiting.has(request.execution_status)),
    approved: closings.filter(request => request.execution_status === "executed"),
    issues: closings.filter(request => !waiting.has(request.execution_status) && request.execution_status !== "executed"),
    other: all.filter(request => request.approval_kind !== "daily_closing"),
  };
  for (const [key, rows] of Object.entries(sections)) {
    if (key === "other") continue;
    rows.sort((a, b) => closingBusinessDate(b).localeCompare(closingBusinessDate(a)) ||
      String(b.created_at || "").localeCompare(String(a.created_at || "")) || Number(b.id) - Number(a.id));
  }
  const counts = Object.fromEntries(Object.entries(sections).map(([key, rows]) => [key, rows.length]));
  counts.other_attention = sections.other.filter(request => attention.has(request.execution_status)).length;
  const rows = sections[view] || [];
  const totalPages = Math.max(1, Math.ceil(rows.length / 25));
  const page = Math.max(1, Math.min(totalPages, requestedPage));
  return {
    requests: rows.slice((page - 1) * 25, page * 25),
    request_views: counts,
    request_view: {key: view, page, page_size: 25, total: rows.length, total_pages: totalPages, business_date: today},
    summary: payload?.summary || all.reduce((summary, request) => {
      summary.total += 1;
      const key = request.execution_status || "unknown";
      summary[key] = (summary[key] || 0) + 1;
      return summary;
    }, {total: 0}),
  };
}

// Keep the existing foreground cadence, but don't wake the API for hidden tabs.
// Explicit open, submit and review refreshes remain owned by the launcher.
export function startApprovalRequestPolling(refresh, {
  browserWindow = window,
  visibilityDocument = document,
  now = Date.now,
} = {}) {
  let lastForegroundRefresh = null;

  const refreshWhenVisible = () => {
    if (!visibilityDocument.hidden) refresh();
  };
  const refreshOnForeground = () => {
    if (visibilityDocument.hidden) {
      lastForegroundRefresh = null;
      return;
    }
    const timestamp = now();
    // Browsers often dispatch visibilitychange and focus together.
    if (lastForegroundRefresh !== null && timestamp - lastForegroundRefresh < 1000) return;
    lastForegroundRefresh = timestamp;
    refresh();
  };

  const interval = browserWindow.setInterval(refreshWhenVisible, 45000);
  browserWindow.addEventListener("focus", refreshOnForeground);
  visibilityDocument.addEventListener("visibilitychange", refreshOnForeground);

  return () => {
    browserWindow.clearInterval(interval);
    browserWindow.removeEventListener("focus", refreshOnForeground);
    visibilityDocument.removeEventListener("visibilitychange", refreshOnForeground);
  };
}
