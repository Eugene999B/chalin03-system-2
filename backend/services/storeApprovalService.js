"use strict";

const crypto = require("node:crypto");
const { requireApprovalHandler } = require("./approvalExecutionErrors");
const {
  createOperationalRequest, getBranchId, getRole, getUserId, hashPayload,
  lockOperationalRequest, normalizeRequestRow, userCanAccessBranch,
} = require("./operationalApprovalService");
const { managerCanReviewRequest } = require("./operationalReviewerPolicy");
const { resolveEffectivePermissions } = require("./permissionOverrideService");

const pages = {
  stock_movement: "products",
  expense_create: "expenses",
  purchase_create: "purchases",
  daily_closing: "daily_closing",
};

function canPostDirectly(req) {
  return ["admin", "manager"].includes(getRole(req));
}

function hasSubmissionAccess(role, permissions, kind) {
  return (kind === "stock_movement" ? role === "staff" : ["staff", "cashier", "auditor"].includes(role)) &&
    permissions.includes("spare_parts.sell") &&
    permissions.includes("page.spare_parts." + pages[kind] + ".view");
}

// The general role middleware grants auditors some write access. Only a
// manager or administrator can post directly, regardless of workspace role.
function storeOperator(kind) {
  return (req, res, next) => {
    if (getBranchId(req) && getUserId(req) && (canPostDirectly(req) ||
        hasSubmissionAccess(getRole(req), req.user.effective_permissions || [], kind))) {
      return next();
    }
    return res.status(403).json({ status: "error", message: "You cannot submit this action in this store." });
  };
}

function storeResult(statusCode, body) {
  return { statusCode, body };
}

function storeEndpoint(action) {
  return async (req, res, next) => {
    try {
      const result = await action(req);
      return res.status(result.statusCode).json(result.body);
    } catch (error) {
      return next(error);
    }
  };
}

function conflict(message) {
  return Object.assign(new Error(message), { statusCode: 409 });
}

async function getActiveClosing(connection, branchId, date) {
  const [rows] = await connection.query(
    "SELECT * FROM audit_unlock_requests WHERE branch_id = ? AND approval_kind = 'daily_closing' " +
    "AND entity_id = ? AND status IN ('pending','approved') " +
    "AND (execution_status = 'executing' OR (execution_status IN ('pending','failed') " +
    "AND (expires_at IS NULL OR expires_at > NOW()))) LIMIT 1 FOR UPDATE",
    [branchId, Number(date.replaceAll("-", ""))]
  );
  return rows.length ? normalizeRequestRow(rows[0]) : null;
}

// Called under the branch lock, after the normal entry checks. No stock,
// expense, payment, closing or SMS side effects precede this decision.
async function queueStoreRequest(connection, req, details) {
  const branchId = getBranchId(req);
  const created = await createOperationalRequest({
    req, connection, branchId, ...details,
    notificationMessage: (req.user.full_name || req.user.username) + " submitted " +
      details.periodLabel + " for approval. Open the Approval Centre to review it.",
  });
  await connection.commit();
  const { id, request_code } = created.request;
  return storeResult(202, {
    status: "success", pending_approval: true, duplicate: created.duplicate,
    message: request_code + (created.duplicate ? " is already awaiting review." :
      " sent for " + (getRole(req) === "auditor" ? "administrator" : "manager or administrator") +
      " approval. No records have been posted yet."),
    request: { id, request_code, execution_status: "pending" },
  });
}

async function lockStoreWrite(connection, req, kind) {
  const branchId = getBranchId(req);
  const [branches] = await connection.query(
    "SELECT id FROM branches WHERE id = ? AND is_active = 1 LIMIT 1 FOR UPDATE", [branchId]
  );
  if (!branches.length) throw conflict("The selected store is no longer active.");
  const claim = req.storeClaim;
  if (!claim) return;

  // Never accept review authority or replacement values from the HTTP body.
  // Recheck the one-time claim and current requester access in this transaction.
  const row = await lockOperationalRequest(connection, claim.request.id);
  const tokenHash = crypto.createHash("sha256").update(claim.executionToken).digest("hex");
  if (!row || row.approval_kind !== kind || row.status !== "approved" ||
      row.execution_status !== "executing" || row.execution_token_hash !== tokenHash ||
      Number(row.branch_id) !== branchId || Number(row.requested_by) !== getUserId(req) ||
      Number(row.reviewed_by) !== Number(claim.reviewer.id) ||
      Number(row.reviewed_by) === Number(row.requested_by) ||
      row.approval_payload_hash !== hashPayload(row.approval_payload) ||
      row.approval_payload_hash !== hashPayload(claim.request.approval_payload) ||
      !managerCanReviewRequest(claim.reviewer.role, claim.reviewer.id, row)) {
    throw conflict("This approval no longer matches the submitted action.");
  }
  const [users] = await connection.query(
    "SELECT id, username, role, is_active, is_login_locked, default_branch_id, can_access_all_branches " +
    "FROM users WHERE id IN (?, ?) FOR UPDATE", [row.requested_by, row.reviewed_by]
  );
  const actor = users.find(u => Number(u.id) === Number(row.requested_by));
  const reviewer = users.find(u => Number(u.id) === Number(row.reviewed_by));
  if (!actor || !reviewer || actor.role !== getRole(req) || reviewer.role !== claim.reviewer.role ||
      users.some(u => !Number(u.is_active) || Number(u.is_login_locked)) ||
      !(await userCanAccessBranch(connection, actor, branchId)) ||
      !(await userCanAccessBranch(connection, reviewer, branchId))) {
    throw conflict("The requester or reviewer no longer has access to this store.");
  }
  const permissions = await resolveEffectivePermissions({ ...actor, workspace_code: "spare_parts" }, { connection });
  if (!hasSubmissionAccess(actor.role, permissions, kind)) {
    throw conflict("The requester no longer has permission to submit this action.");
  }
}

// The business record and its executed flag must commit together, including
// when a response is lost after commit or another reviewer tries to retry.
async function completeStoreWrite(connection, req, recordId) {
  if (!req.storeClaim) return;
  const { request, reviewer } = req.storeClaim;
  const [result] = await connection.query(
    "UPDATE audit_unlock_requests SET execution_status = 'executed', executed_at = NOW(), " +
    "execution_result_json = ?, execution_error = NULL, execution_token_hash = NULL " +
    "WHERE id = ? AND reviewed_by = ? AND execution_status = 'executing'",
    [JSON.stringify({ record_id: recordId, approved_by: reviewer.id }), request.id, reviewer.id]
  );
  if (Number(result.affectedRows) !== 1) throw conflict("The approval was already processed.");
}

async function executeStoreRequest(claim) {
  const { request } = claim;
  const handlers = {
    stock_movement: () => require("../routes/productRoutes").recordStockMovement,
    expense_create: () => require("../routes/expenseRoutes").recordExpense,
    purchase_create: () => require("../routes/purchaseRoutes").recordPurchase,
    daily_closing: () => require("../routes/dailyClosingRoutes").recordClosing,
  };
  const body = request.approval_payload;
  if (!handlers[request.approval_kind] || !body || hashPayload(body) !== request.approval_payload_hash) {
    throw conflict("The submitted details could not be verified.");
  }
  const action = requireApprovalHandler(handlers[request.approval_kind]());
  const result = await action({
    user: {
      id: request.requested_by, role: request.requested_by_role,
      full_name: request.requested_by_name, username: request.requested_by_username,
      branch_id: request.branch_id, workspace_code: "spare_parts",
    },
    storeClaim: claim, body, validated: { body, params: { id: request.entity_id } },
  });
  if (result.statusCode !== 201) {
    const statusCode = Number(result.statusCode);
    const message = statusCode >= 400 && statusCode < 500
      ? result.body?.message || "Could not post this action."
      : "Could not record the approved transaction.";
    throw Object.assign(new Error(message), { statusCode, code: result.body?.code });
  }
  return result.body;
}

module.exports = {
  canPostDirectly, storeOperator, storeEndpoint, storeResult, queueStoreRequest,
  getActiveClosing, lockStoreWrite, completeStoreWrite, executeStoreRequest,
};
