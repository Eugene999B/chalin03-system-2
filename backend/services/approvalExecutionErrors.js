"use strict";

const databaseConnectionCodes = new Set([
  "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE",
  "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN", "PROTOCOL_CONNECTION_LOST",
  "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR", "ER_CON_COUNT_ERROR", "ER_SERVER_SHUTDOWN",
]);

function safeCode(value) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,79}$/.test(value)
    ? value : undefined;
}

function approvalExecutionFailure(error) {
  const code = safeCode(error?.code);
  const status = Number(error?.statusCode);
  if (databaseConnectionCodes.has(code)) {
    return { status: 503, code: "APPROVAL_DATABASE_UNAVAILABLE",
      message: "The database connection was interrupted. Refresh the Approval Centre and verify the request status before retrying." };
  }
  if (code === "APPROVAL_HANDLER_UNAVAILABLE") {
    return { status: 503, code,
      message: "The approved action is temporarily unavailable. Contact the system administrator before retrying." };
  }
  if (status >= 400 && status < 500 && error.message) {
    return { status, code: code || "APPROVED_ACTION_FAILED", message: error.message };
  }
  return { status: 500, code: "APPROVED_ACTION_FAILED",
    message: "Unable to record the transaction. Review the request before retrying." };
}

// Never log approval payloads, receipt/customer details, SQL, credentials or tokens.
function logApprovalExecutionFailure(request, stage, error) {
  console.error("Operational approval execution failed", {
    request_id: request?.id, approval_kind: request?.approval_kind, stage,
    error_code: safeCode(error?.code) || "UNCLASSIFIED",
    status: Number(error?.statusCode) || null,
    error_type: ["TypeError", "ReferenceError", "RangeError"].includes(error?.name)
      ? error.name : "Error",
  });
}

function requireApprovalHandler(handler) {
  if (typeof handler !== "function") {
    throw Object.assign(new Error("Missing approval transaction handler."), {
      code: "APPROVAL_HANDLER_UNAVAILABLE", statusCode: 503,
    });
  }
  return handler;
}

module.exports = { approvalExecutionFailure, logApprovalExecutionFailure, requireApprovalHandler };
