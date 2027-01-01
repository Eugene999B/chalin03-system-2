"use strict";

const { hashPayload, lockOperationalRequest } = require("./operationalApprovalService");
const { managerCanReviewRequest } = require("./operationalReviewerPolicy");

function invalidClaim() {
  return Object.assign(new Error("The sale correction approval is no longer active. Refresh the Approval Centre."), {
    statusCode: 409, code: "SALE_CORRECTION_APPROVAL_INVALID",
  });
}

// Called after locking the sale and before writing any changes. A concurrent
// execution or failed/timed-out claim cannot start a second financial write.
async function lockSaleCorrectionApproval(connection, req, kind, saleId, branchId) {
  const execution = req.approvalExecution;
  if (!execution) return;
  const row = await lockOperationalRequest(connection, execution.request_id);
  if (!row || !["sale_edit", "sale_void"].includes(kind) ||
      row.approval_kind !== kind || execution.approval_kind !== kind ||
      row.status !== "approved" || row.execution_status !== "executing" ||
      !execution.execution_token_hash || row.execution_token_hash !== execution.execution_token_hash ||
      Number(row.entity_id) !== Number(saleId) || Number(row.branch_id) !== Number(branchId) ||
      Number(row.requested_by) !== Number(req.user.id) ||
      Number(row.reviewed_by) !== Number(execution.approved_by) ||
      Number(row.requester_is_active) !== 1 ||
      (execution.reviewer_role === "manager" && !managerCanReviewRequest("manager", execution.approved_by, row)) ||
      row.approval_payload_hash !== execution.approval_payload_hash ||
      row.approval_payload_hash !== hashPayload(row.approval_payload)) {
    throw invalidClaim();
  }
}

// Same database transaction as stock, debt, payment and audit changes.
// A lost HTTP response after commit must not mark a posted correction failed.
async function completeSaleCorrectionApproval(connection, req, saleId, kind) {
  const execution = req.approvalExecution;
  if (!execution) return;
  const [updated] = await connection.query(
    "UPDATE audit_unlock_requests SET execution_status='executed', executed_at=NOW(), " +
    "execution_result_json=?, execution_error=NULL, execution_token_hash=NULL " +
    "WHERE id=? AND approval_kind=? AND execution_status='executing' AND execution_token_hash=? AND reviewed_by=?",
    [JSON.stringify({ sale_id: Number(saleId), action: kind, approved_by: execution.approved_by }),
      execution.request_id, kind, execution.execution_token_hash, execution.approved_by]
  );
  if (Number(updated.affectedRows) !== 1) throw invalidClaim();
}

module.exports = { lockSaleCorrectionApproval, completeSaleCorrectionApproval };
