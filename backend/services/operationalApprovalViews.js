"use strict";

const PAGE_SIZE = 25;
const CLOSING = "aur.approval_kind = 'daily_closing'";
const BUSINESS_DATE = "COALESCE(JSON_UNQUOTE(JSON_EXTRACT(aur.approval_payload_json, '$.closing_date')), '')";
const EXECUTION_STATE = "(CASE WHEN aur.execution_status IN ('pending','failed') AND aur.expires_at IS NOT NULL AND aur.expires_at <= NOW() THEN 'expired' ELSE COALESCE(aur.execution_status, 'unknown') END)";
const AWAITING = EXECUTION_STATE + " IN ('pending','executing')";
const ATTENTION = EXECUTION_STATE + " IN ('pending','failed')";

function approvalViewDefinition(view, now = new Date()) {
  // Ghana's business timezone is UTC throughout the year. Never use the
  // request creation timestamp as a substitute for the actual closing date.
  const businessDate = now.toISOString().slice(0, 10);
  const sections = {
    today: { sql: CLOSING + " AND " + BUSINESS_DATE + " = ?", params: [businessDate] },
    backlog: { sql: CLOSING + " AND " + BUSINESS_DATE + " <> ? AND " + AWAITING, params: [businessDate] },
    approved: { sql: CLOSING + " AND " + EXECUTION_STATE + " = 'executed'", params: [] },
    issues: { sql: CLOSING + " AND " + EXECUTION_STATE + " NOT IN ('pending','executing','executed')", params: [] },
    other: { sql: "aur.approval_kind <> 'daily_closing'", params: [] },
  };
  if (!Object.hasOwn(sections, view)) {
    throw Object.assign(new Error("Choose a valid Approval Centre section."), { statusCode: 400, code: "INVALID_APPROVAL_VIEW" });
  }
  const summaryConditions = {
    pending: EXECUTION_STATE + " = 'pending'",
    executing: EXECUTION_STATE + " = 'executing'",
    executed: EXECUTION_STATE + " = 'executed'",
    failed: EXECUTION_STATE + " = 'failed'",
    rejected: EXECUTION_STATE + " = 'rejected'",
    expired: EXECUTION_STATE + " = 'expired'",
  };
  const counts = [
    "COUNT(*) AS summary_total",
    ...Object.entries(summaryConditions).map(([key, sql]) => `COUNT(CASE WHEN ${sql} THEN 1 END) AS summary_${key}`),
    ...Object.entries(sections).map(([key, section]) => `COUNT(CASE WHEN ${section.sql} THEN 1 END) AS view_${key}`),
    `COUNT(CASE WHEN aur.approval_kind <> 'daily_closing' AND ${ATTENTION} THEN 1 END) AS other_attention`,
  ];
  return {
    businessDate, selection: sections[view],
    countSql: counts.join(",\n       "),
    countParams: Object.values(sections).flatMap(section => section.params),
    orderBy: view === "other" ? null : BUSINESS_DATE + " DESC, aur.created_at DESC, aur.id DESC",
  };
}

function approvalViewMetadata(view, definition, row, requestedPage) {
  const summary = Object.fromEntries(["total", "pending", "executing", "executed", "failed", "rejected", "expired"]
    .map(key => [key, Number(row?.["summary_" + key] || 0)]));
  const views = Object.fromEntries(["today", "backlog", "approved", "issues", "other"]
    .map(key => [key, Number(row?.["view_" + key] || 0)]));
  views.other_attention = Number(row?.other_attention || 0);
  const total = views[view];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(totalPages, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
  return { summary, views, page: { key: view, page, page_size: PAGE_SIZE, total, total_pages: totalPages,
    business_date: definition.businessDate } };
}

module.exports = { approvalViewDefinition, approvalViewMetadata, PAGE_SIZE };
