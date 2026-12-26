const crypto = require("crypto");
const express = require("express");
const db = require("../config/db");
const { requireAuth } = require("../middleware/authMiddleware");
const { buildRateLimiter } = require("../middleware/securityMiddleware");
const {
  getSmsConfig,
  normalizeGhanaPhone,
  sendSms,
} = require("../services/smsService");
const {
  buildArkeselDeliveryCallbackUrl,
  getSmsDeliverySyncConfig,
  getSmsDeliverySyncState,
  fetchArkeselMessageReports,
  interpretArkeselReport,
  updateAutomaticStatus,
} = require("../services/smsDeliveryStatusService");
const {
  applySmsStatusTransition,
  estimateSmsSegments,
  extractProviderMessageId,
  extractProviderStatus,
  humanizeSmsStatus,
  isSubmissionAccepted,
  normalizeSmsDeliveryStatus,
} = require("../services/smsReliabilityService");

const router = express.Router();

const LIVE_BULK_CONFIRMATION_TEXT = "SEND LIVE BULK SMS";
const deliveryReportLimiter = buildRateLimiter({
  windowMinutes: 15,
  max: Number(process.env.SMS_DELIVERY_REPORT_RATE_LIMIT_MAX || 300),
  message: "Too many SMS delivery-report requests.",
});

/**
 * This project database config may expose execute(), query(), pool.execute(),
 * pool.query(), connection.execute(), or promise().execute().
 * This helper makes the SMS route work with the existing db.js structure.
 */
async function runQuery(sql, params = []) {
  const candidates = [];

  function addCandidate(client) {
    if (client && !candidates.includes(client)) {
      candidates.push(client);
    }
  }

  addCandidate(db);
  addCandidate(db?.pool);
  addCandidate(db?.connection);
  addCandidate(db?.db);

  try {
    if (typeof db?.promise === "function") {
      addCandidate(db.promise());
    }
  } catch {
    // Ignore unavailable promise wrapper.
  }

  try {
    if (typeof db?.pool?.promise === "function") {
      addCandidate(db.pool.promise());
    }
  } catch {
    // Ignore unavailable promise wrapper.
  }

  try {
    if (typeof db?.connection?.promise === "function") {
      addCandidate(db.connection.promise());
    }
  } catch {
    // Ignore unavailable promise wrapper.
  }

  try {
    if (typeof db?.db?.promise === "function") {
      addCandidate(db.db.promise());
    }
  } catch {
    // Ignore unavailable promise wrapper.
  }

  for (const client of candidates) {
    if (typeof client.execute === "function") {
      return client.execute(sql, params);
    }

    if (typeof client.query === "function") {
      return client.query(sql, params);
    }
  }

  throw new Error(
    "Database connection error: no query/execute method found in config/db.js."
  );
}

function asyncHandler(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res, next);
    } catch (error) {
      console.error("SMS route error:", error);

      res.status(500).json({
        status: "error",
        message:
          error.message ||
          "Something went wrong while processing the SMS request.",
      });
    }
  };
}

function getUserId(req) {
  return req.user?.id || req.user?.user_id || null;
}

function getUserRole(req) {
  return String(req.user?.role || "").toLowerCase();
}

function getBranchId(req) {
  const possibleBranchId =
    req.body?.branch_id ||
    req.query?.branch_id ||
    req.headers["x-branch-id"] ||
    req.user?.branch_id ||
    req.user?.default_branch_id ||
    req.user?.selected_branch_id ||
    1;

  const branchId = Number(possibleBranchId);

  if (!Number.isInteger(branchId) || branchId <= 0) {
    return 1;
  }

  return branchId;
}

function requireReceiptPermission(req, res, next) {
  const role = getUserRole(req);
  const branch = Number(req.user?.branch_id);
  if (["admin","manager","staff","cashier"].includes(role) &&
      Number.isSafeInteger(branch) && branch > 0 &&
      (["admin","manager"].includes(role) || req.user.effective_permissions?.includes("spare_parts.sell"))) return next();
  return res.status(403).json({status:"error",message:"You cannot send a sales receipt in this store."});
}

function requireSmsPermission(req, res, next) {
  const role = getUserRole(req);

  if (!["admin", "manager"].includes(role)) {
    return res.status(403).json({
      status: "error",
      message: "Only admin or manager can send custom SMS messages.",
    });
  }

  next();
}

function requireSmsHistoryAdmin(req, res, next) {
  const role = getUserRole(req);

  if (role !== "admin") {
    return res.status(403).json({
      status: "error",
      message: "Only an administrator can clear, restore, or permanently delete archived SMS history.",
    });
  }

  next();
}

function cleanSmsHistoryView(value) {
  const view = String(value || "active").trim().toLowerCase();
  return ["active", "archived", "all"].includes(view) ? view : "active";
}

async function updateSmsHistoryArchiveState({
  branchId,
  userId,
  archive,
  reason,
}) {
  const pool = db?.pool;

  if (!pool || typeof pool.getConnection !== "function") {
    throw new Error("Database transaction support is unavailable.");
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const whereSql = archive
      ? "branch_id = ? AND archived_at IS NULL AND NOT (status='pending' AND COALESCE(source_reference,'') LIKE 'team-sms:%' AND COALESCE(status_reason,'') IN ('Queued for background team SMS submission.','Background team SMS submission claimed; check provider history before retrying.'))"
      : "branch_id = ? AND archived_at IS NOT NULL";

    const [result] = archive
      ? await connection.execute(
          `UPDATE sms_log
           SET archived_at = NOW(),
               archived_by = ?,
               archive_reason = ?
           WHERE ${whereSql}`,
          [userId, reason, branchId]
        )
      : await connection.execute(
          `UPDATE sms_log
           SET archived_at = NULL,
               archived_by = NULL,
               archive_reason = NULL
           WHERE ${whereSql}`,
          [branchId]
        );

    const action = archive ? "SMS_HISTORY_ARCHIVED" : "SMS_HISTORY_RESTORED";
    const details = JSON.stringify({
      branch_id: branchId,
      record_count: Number(result?.affectedRows || 0),
      reason,
    });

    const affectedRows = Number(result?.affectedRows || 0);

    if (affectedRows === 0) {
      await connection.rollback();
      return { affectedRows: 0 };
    }

    await connection.execute(
      `INSERT INTO activity_log (branch_id, user_id, action, details)
       VALUES (?, ?, ?, ?)`,
      [branchId, userId, action, details]
    );

    await connection.commit();

    return { affectedRows };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Preserve the original transaction error.
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function permanentlyDeleteArchivedSmsHistory({
  branchId,
  userId,
}) {
  const pool = db?.pool;

  if (!pool || typeof pool.getConnection !== "function") {
    throw new Error("Database transaction support is unavailable.");
  }

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    const [summaryRows] = await connection.execute(
      `SELECT
         COUNT(*) AS record_count,
         MIN(created_at) AS oldest_created_at,
         MAX(created_at) AS newest_created_at,
         COALESCE(SUM(segment_count), 0) AS segment_count,
         COALESCE(SUM(estimated_credits), 0) AS estimated_credits
       FROM sms_log
       WHERE branch_id = ?
         AND archived_at IS NOT NULL`,
      [branchId]
    );

    const summary = summaryRows[0] || {};
    const recordCount = Number(summary.record_count || 0);

    if (recordCount === 0) {
      await connection.rollback();

      return {
        affectedRows: 0,
        summary: {
          record_count: 0,
        },
      };
    }

    const activityDetails = JSON.stringify({
      branch_id: branchId,
      record_count: recordCount,
      oldest_created_at: summary.oldest_created_at || null,
      newest_created_at: summary.newest_created_at || null,
      segment_count: Number(summary.segment_count || 0),
      estimated_credits: Number(summary.estimated_credits || 0),
      confirmation: "DELETE ARCHIVED SMS",
      scope: "archived_sms_only",
    });

    await connection.execute(
      `INSERT INTO activity_log (branch_id, user_id, action, details)
       VALUES (?, ?, ?, ?)`,
      [
        branchId,
        userId,
        "SMS_HISTORY_PERMANENTLY_DELETED",
        activityDetails,
      ]
    );

    await connection.execute(
      `UPDATE sms_log child
       JOIN sms_log archived
         ON child.original_log_id = archived.id
       SET child.original_log_id = NULL
       WHERE archived.branch_id = ?
         AND archived.archived_at IS NOT NULL`,
      [branchId]
    );

    const [deleteResult] = await connection.execute(
      `DELETE FROM sms_log
       WHERE branch_id = ?
         AND archived_at IS NOT NULL`,
      [branchId]
    );

    const affectedRows = Number(deleteResult?.affectedRows || 0);

    if (affectedRows !== recordCount) {
      throw new Error(
        `Archived SMS deletion count mismatch. Expected ${recordCount}, deleted ${affectedRows}.`
      );
    }

    await connection.commit();

    return {
      affectedRows,
      summary: {
        record_count: recordCount,
        oldest_created_at: summary.oldest_created_at || null,
        newest_created_at: summary.newest_created_at || null,
        segment_count: Number(summary.segment_count || 0),
        estimated_credits: Number(summary.estimated_credits || 0),
      },
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Preserve the original transaction error.
    }

    throw error;
  } finally {
    connection.release();
  }
}
function safeJson(value) {
  try {
    return JSON.stringify(value || {});
  } catch {
    return String(value || "");
  }
}

function cleanMessage(value) {
  return String(value || "").trim();
}

function cleanCustomerIds(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
}

function formatMoney(value) {
  return Number(value || 0).toFixed(2);
}

function truncateMessage(message, maxLength = 480) {
  const cleanSmsMessage = String(message || "").trim();

  if (cleanSmsMessage.length <= maxLength) {
    return cleanSmsMessage;
  }

  return `${cleanSmsMessage.slice(0, maxLength - 3)}...`;
}

function firstValidGhanaPhone(...values) {
  for (const value of values) {
    const rawValue = String(value || "").trim();

    if (!rawValue) {
      continue;
    }

    const possiblePhones = rawValue
      .split(/[\/,;|]+/)
      .map((item) => item.trim())
      .filter(Boolean);

    for (const possiblePhone of possiblePhones) {
      const normalizedPhone = normalizeGhanaPhone(possiblePhone);

      if (normalizedPhone) {
        return normalizedPhone;
      }
    }

    const normalizedFullValue = normalizeGhanaPhone(rawValue);

    if (normalizedFullValue) {
      return normalizedFullValue;
    }
  }

  return "";
}

function getTodayDateText() {
  return new Date().toISOString().slice(0, 10);
}

function addOneDay(dateText) {
  const [year, month, day] = String(dateText || "")
    .split("-")
    .map((part) => Number(part));

  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + 1);

  return date.toISOString().slice(0, 10);
}

function getDateRange(value) {
  const requestedDate = String(value || "").trim();
  const dateText = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
    ? requestedDate
    : getTodayDateText();

  const nextDateText = addOneDay(dateText);

  return {
    dateText,
    nextDateText,
    startDateTime: `${dateText} 00:00:00`,
    endDateTime: `${nextDateText} 00:00:00`,
  };
}

async function getTableColumns(tableName) {
  const allowedTableNames = new Set([
    "sales",
    "expenses",
    "debts",
    "debt_payments",
    "products",
  ]);

  if (!allowedTableNames.has(tableName)) {
    throw new Error(`Unsupported table name: ${tableName}`);
  }

  const [columns] = await runQuery(`SHOW COLUMNS FROM \`${tableName}\``);

  return columns.map((column) => column.Field);
}

async function writeSmsLog({
  branchId,
  phone,
  message,
  smsType,
  status,
  provider,
  senderId,
  providerMessageId,
  providerStatus,
  statusReason,
  segmentCount,
  estimatedCredits,
  retryCount = 0,
  originalLogId = null,
  sourceReference = null,
  providerResponse,
  sentBy,
  submittedAt = null,
  deliveryConfirmedAt = null,
}) {
  const sentAt = isSubmissionAccepted(status) ? submittedAt || new Date() : null;
  const [result] = await runQuery(
    `
      INSERT INTO sms_log (
        branch_id,
        recipient_phone,
        message,
        sms_type,
        status,
        provider,
        sender_id,
        provider_message_id,
        provider_status,
        status_reason,
        segment_count,
        estimated_credits,
        retry_count,
        original_log_id,
        source_reference,
        provider_response,
        sent_by,
        sent_at,
        submitted_at,
        delivery_confirmed_at,
        last_status_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      branchId || null,
      phone,
      message,
      smsType || "other",
      status,
      provider || null,
      senderId || null,
      providerMessageId || null,
      providerStatus || null,
      statusReason || null,
      Math.max(Number(segmentCount || 1), 1),
      Math.max(Number(estimatedCredits ?? segmentCount ?? 1), 0),
      Math.max(Number(retryCount || 0), 0),
      originalLogId || null,
      sourceReference || null,
      safeJson(providerResponse).slice(0, 12000),
      sentBy || null,
      sentAt,
      submittedAt,
      deliveryConfirmedAt,
      new Date(),
    ]
  );

  return Number(result?.insertId || 0) || null;
}

async function updateSmsLog(logId, updates) {
  if (!logId) return;

  await runQuery(
    `UPDATE sms_log
     SET status = ?,
         provider = ?,
         sender_id = ?,
         provider_message_id = ?,
         provider_status = ?,
         status_reason = ?,
         segment_count = ?,
         estimated_credits = ?,
         provider_response = ?,
         sent_at = ?,
         submitted_at = ?,
         delivery_confirmed_at = ?,
         last_status_at = ?
     WHERE id = ?`,
    [
      updates.status,
      updates.provider || null,
      updates.senderId || null,
      updates.providerMessageId || null,
      updates.providerStatus || null,
      updates.statusReason || null,
      Math.max(Number(updates.segmentCount || 1), 1),
      Math.max(Number(updates.estimatedCredits ?? updates.segmentCount ?? 1), 0),
      safeJson(updates.providerResponse).slice(0, 12000),
      isSubmissionAccepted(updates.status)
        ? updates.submittedAt || new Date()
        : null,
      updates.submittedAt || null,
      updates.status === "delivered"
        ? updates.deliveryConfirmedAt || new Date()
        : null,
      new Date(),
      logId,
    ]
  );
}

async function updateSmsLogSafely(logId, updates) {
  try {
    await updateSmsLog(logId, updates);
    return null;
  } catch (error) {
    console.error("SMS evidence update failed:", error);
    return error.message || "SMS evidence could not be updated.";
  }
}

function smsResultHttpStatus(result) {
  if (result?.status === "delivered") return 200;
  if (isSubmissionAccepted(result?.status)) return 202;
  return 400;
}

function smsResultApiStatus(result) {
  if (result?.status === "delivered") return "success";
  if (isSubmissionAccepted(result?.status)) return "accepted";
  return "error";
}

function smsResultMessage(result) {
  if (result?.message) return result.message;
  if (result?.status === "delivered") return "SMS delivery confirmed.";
  if (result?.status === "accepted") {
    return "SMS sent. Arkesel accepted the submission; delivery confirmation may follow automatically.";
  }
  if (result?.status === "delivery_unknown") {
    return "SMS submission recorded, but delivery confirmation is unavailable.";
  }
  return "SMS submission failed.";
}

function secureTokenMatches(expected, actual) {
  const expectedBuffer = Buffer.from(String(expected || ""));
  const actualBuffer = Buffer.from(String(actual || ""));
  return (
    expectedBuffer.length > 0 &&
    expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

async function sendAndLogSms({
  branchId,
  phone,
  message,
  smsType,
  sentBy,
  sourceReference = null,
  originalLogId = null,
  retryCount = 0,
}) {
  const config = getSmsConfig();
  const normalizedPhone = normalizeGhanaPhone(phone);
  const metrics = estimateSmsSegments(message);

  if (!normalizedPhone) {
    const failureMessage = "Invalid Ghana phone number.";
    const logId = await writeSmsLog({
      branchId,
      phone: phone || "",
      message,
      smsType,
      status: "failed",
      provider: config.provider,
      senderId: config.senderId,
      statusReason: failureMessage,
      segmentCount: metrics.segment_count,
      estimatedCredits: 0,
      retryCount,
      originalLogId,
      sourceReference,
      providerResponse: { error: failureMessage },
      sentBy,
    });

    return {
      log_id: logId,
      phone,
      normalized_phone: "",
      status: "failed",
      status_label: humanizeSmsStatus("failed"),
      message: failureMessage,
      status_code: null,
      provider: config.provider,
      sender_id: config.senderId,
      provider_message_id: null,
      provider_status: null,
      segment_count: metrics.segment_count,
      estimated_credits: 0,
      provider_response: { error: failureMessage },
    };
  }

  const pendingLogId = await writeSmsLog({
    branchId,
    phone: normalizedPhone,
    message,
    smsType,
    status: "pending",
    provider: config.provider,
    senderId: config.senderId,
    segmentCount: metrics.segment_count,
    estimatedCredits: config.provider === "mock" ? 0 : metrics.estimated_credits,
    retryCount,
    originalLogId,
    sourceReference,
    providerResponse: { message: "Preparing provider submission." },
    sentBy,
  });

  let result;

  try {
    result = await sendSms({ to: normalizedPhone, message });
  } catch (error) {
    const providerResponse = error.providerResponse || null;
    const failureMessage = error.message || "SMS failed.";
    const submissionUncertain =
      !error.statusCode ||
      Number(error.statusCode) === 408 ||
      /delivery is unknown|timed out|network error/i.test(
        `${failureMessage} ${safeJson(providerResponse)}`
      );
    const finalStatus = submissionUncertain ? "delivery_unknown" : "failed";
    const statusReason = submissionUncertain
      ? `${failureMessage} Provider acceptance could not be confirmed. Check the provider dashboard before retrying.`
      : failureMessage;

    const logUpdateWarning = await updateSmsLogSafely(pendingLogId, {
      status: finalStatus,
      provider: error.provider || config.provider,
      senderId: config.senderId,
      providerMessageId: error.providerMessageId || null,
      providerStatus: error.providerStatus || null,
      statusReason,
      segmentCount: metrics.segment_count,
      estimatedCredits: submissionUncertain ? metrics.estimated_credits : 0,
      providerResponse: {
        error: failureMessage,
        statusCode: error.statusCode || null,
        provider: error.provider || null,
        providerResponse,
        submissionUncertain,
      },
      submittedAt: submissionUncertain ? new Date() : null,
    });

    return {
      log_id: pendingLogId,
      phone,
      normalized_phone: normalizedPhone,
      status: finalStatus,
      status_label: humanizeSmsStatus(finalStatus),
      message: submissionUncertain
        ? "Provider acceptance could not be confirmed. Delivery is unknown; check the provider dashboard before retrying."
        : failureMessage,
      status_code: error.statusCode || null,
      provider: error.provider || config.provider,
      sender_id: config.senderId,
      provider_message_id: error.providerMessageId || null,
      provider_status: error.providerStatus || null,
      segment_count: metrics.segment_count,
      estimated_credits: submissionUncertain ? metrics.estimated_credits : 0,
      provider_response: providerResponse,
      log_update_warning: logUpdateWarning,
    };
  }

  const status = result.status || "delivery_unknown";
  const statusReason =
    status === "delivered"
      ? "Provider reported delivery."
      : status === "accepted"
      ? "SMS sent. Provider accepted the submission."
      : "Delivery confirmation is unavailable.";

  const logUpdateWarning = await updateSmsLogSafely(pendingLogId, {
    status,
    provider: result.provider,
    senderId: result.senderId || config.senderId,
    providerMessageId: result.providerMessageId,
    providerStatus: result.providerStatus,
    statusReason,
    segmentCount: result.segmentCount || metrics.segment_count,
    estimatedCredits:
      result.estimatedCredits ??
      (config.provider === "mock" ? 0 : metrics.estimated_credits),
    providerResponse: result.providerResponse,
    submittedAt: result.submittedAt || new Date(),
    deliveryConfirmedAt: status === "delivered" ? new Date() : null,
  });

  return {
    log_id: pendingLogId,
    phone,
    normalized_phone: normalizedPhone,
    status,
    status_label: humanizeSmsStatus(status),
    message:
      status === "delivered"
        ? "SMS delivery confirmed."
        : status === "accepted"
        ? "SMS sent. Arkesel accepted the submission; delivery confirmation may follow automatically."
        : "SMS recorded, but delivery confirmation is unavailable.",
    provider: result.provider,
    sender_id: result.senderId || config.senderId,
    provider_message_id: result.providerMessageId || null,
    provider_status: result.providerStatus || null,
    status_code: null,
    segment_count: result.segmentCount || metrics.segment_count,
    estimated_credits:
      result.estimatedCredits ??
      (config.provider === "mock" ? 0 : metrics.estimated_credits),
    provider_response: result.providerResponse || null,
    log_update_warning: logUpdateWarning,
  };
}

async function handleDeliveryReport(req, res) {
  const config = getSmsConfig();

  if (!config.deliveryWebhookSecret) {
    return res.status(503).json({
      status: "error",
      message:
        "SMS delivery callback is not enabled. Automatic provider polling remains available.",
    });
  }

  const suppliedToken =
    req.headers["x-sms-webhook-secret"] || req.query.token || req.body?.token;

  if (!secureTokenMatches(config.deliveryWebhookSecret, suppliedToken)) {
    return res.status(401).json({
      status: "error",
      message: "Invalid delivery-report token.",
    });
  }

  const deliveryPayload = {
    ...(req.query || {}),
    ...(req.body && typeof req.body === "object" ? req.body : {}),
  };
  delete deliveryPayload.token;

  const providerMessageId = extractProviderMessageId(deliveryPayload);
  const providerStatus = extractProviderStatus(deliveryPayload);
  const normalizedStatus = normalizeSmsDeliveryStatus(
    providerStatus,
    "delivery_unknown"
  );

  if (!providerMessageId) {
    return res.status(400).json({
      status: "error",
      message: "Delivery report does not contain sms_id or a message UUID.",
    });
  }

  const [matchingLogs] = await runQuery(
    `SELECT id, status
     FROM sms_log
     WHERE provider_message_id = ? AND LOWER(provider) = 'arkesel'`,
    [providerMessageId]
  );

  let updatedRecords = 0;
  let finalStatus = normalizedStatus;

  for (const log of matchingLogs) {
    finalStatus = applySmsStatusTransition(log.status, normalizedStatus);
    const [result] = await runQuery(
      `UPDATE sms_log
       SET status = ?,
           provider_status = ?,
           status_reason = ?,
           delivery_report_response = ?,
           delivery_confirmed_at =
             CASE
               WHEN ? = 'delivered' THEN COALESCE(delivery_confirmed_at, NOW())
               ELSE delivery_confirmed_at
             END,
           last_status_at = NOW()
       WHERE id = ?`,
      [
        finalStatus,
        providerStatus || null,
        `Automatic Arkesel delivery callback: ${humanizeSmsStatus(
          finalStatus
        )}${providerStatus ? ` (${providerStatus})` : ""}.`,
        safeJson(deliveryPayload).slice(0, 12000),
        finalStatus,
        log.id,
      ]
    );
    updatedRecords += Number(result?.affectedRows || 0);
  }

  return res.json({
    status: "success",
    provider_message_id: providerMessageId,
    delivery_status: finalStatus,
    provider_report_status: normalizedStatus,
    updated_records: updatedRecords,
    matched: matchingLogs.length > 0,
  });
}

router.get(
  "/delivery-report",
  deliveryReportLimiter,
  asyncHandler(handleDeliveryReport)
);

router.post(
  "/delivery-report",
  deliveryReportLimiter,
  asyncHandler(handleDeliveryReport)
);

router.get(
  "/status",
  requireAuth,
  asyncHandler(async (req, res) => {
    const config = getSmsConfig();
    const deliverySyncConfig = getSmsDeliverySyncConfig(config);
    const deliverySyncState = getSmsDeliverySyncState(deliverySyncConfig);
    const callbackReady = Boolean(
      buildArkeselDeliveryCallbackUrl(deliverySyncConfig)
    );

    const provider = String(config.provider || "mock").toLowerCase();
    const smsEnabled = Boolean(config.enabled);
    const isMock = provider === "mock";
    const isArkesel = provider === "arkesel";
    const isHubtel = provider === "hubtel";
    const isLive = smsEnabled && !isMock;

    const arkeselReady = Boolean(config.arkeselApiKey && config.senderId);
    const hubtelReady = Boolean(
      config.hubtelClientId &&
        config.hubtelClientSecret &&
        config.senderId
    );

    let providerLabel = "Mock";
    let modeTitle = "SMS MODE: MOCK";
    let modeMessage =
      "Safe testing mode. SMS records will be saved, but no real SMS credit will be used.";
    let safetyLevel = "safe";

    if (!smsEnabled) {
      providerLabel = "Disabled";
      modeTitle = "SMS DISABLED";
      modeMessage =
        "SMS sending is turned off. The system will not send SMS until SMS_ENABLED=true.";
      safetyLevel = "disabled";
    } else if (isArkesel) {
      providerLabel = "Arkesel";
      modeTitle = "SMS MODE: ARKESEL LIVE";
      modeMessage = arkeselReady
        ? "Live SMS is active. Provider acceptance spends credit, but acceptance does not prove delivery to the phone."
        : "Arkesel is selected, but the API key or Sender ID is missing. Live SMS will fail until configured.";
      safetyLevel = arkeselReady ? "live" : "warning";
    } else if (isHubtel) {
      providerLabel = "Hubtel";
      modeTitle = "SMS MODE: HUBTEL LIVE";
      modeMessage = hubtelReady
        ? "Live SMS is active. Provider acceptance spends credit, but acceptance does not prove delivery to the phone."
        : "Hubtel is selected, but Client ID, Client Secret, or Sender ID is missing. Live SMS will fail until configured.";
      safetyLevel = hubtelReady ? "live" : "warning";
    } else if (!isMock) {
      providerLabel = provider || "Unknown";
      modeTitle = "SMS PROVIDER ERROR";
      modeMessage = `Unsupported SMS provider "${provider}". Use mock, arkesel, or hubtel.`;
      safetyLevel = "danger";
    }

    res.json({
      status: "success",
      sms: {
        enabled: smsEnabled,
        provider,
        provider_label: providerLabel,
        sender_id: config.senderId || "",
        live_sending: isLive,
        safety_level: safetyLevel,
        mode_title: modeTitle,
        mode_message: modeMessage,
        arkesel_ready: arkeselReady,
        hubtel_ready: hubtelReady,
        supported_providers: ["mock", "arkesel", "hubtel"],
        live_bulk_confirmation_text: LIVE_BULK_CONFIRMATION_TEXT,
        delivery_tracking_enabled:
          callbackReady || deliverySyncState.ready,
        delivery_callback_ready: callbackReady,
        delivery_polling_ready: deliverySyncState.ready,
        delivery_poll_interval_seconds:
          deliverySyncState.poll_interval_seconds,
        delivery_sync_started: deliverySyncState.started,
        delivery_last_checked_at:
          deliverySyncState.last_completed_at,
        delivery_last_error: deliverySyncState.last_error,
        delivery_status_notice:
          callbackReady && deliverySyncState.ready
            ? "Automatic delivery tracking is active through Arkesel callbacks and provider status checks."
            : deliverySyncState.ready
              ? "Automatic delivery tracking is active through Arkesel provider status checks."
              : "Accepted by provider is not the same as delivered. Automatic delivery tracking is not ready.",
      },
    });
  })
);

router.get(
  "/customers",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);

    const [customers] = await runQuery(
      `
        SELECT id, name, phone, location
        FROM customers
        WHERE branch_id = ?
          AND phone IS NOT NULL
          AND TRIM(phone) <> ''
        ORDER BY name ASC, id DESC
      `,
      [branchId]
    );

    res.json({
      status: "success",
      branch_id: branchId,
      count: customers.length,
      customers,
    });
  })
);

router.post("/logs/:id/check-delivery",requireAuth,requireSmsPermission,buildRateLimiter({windowMinutes:5,max:15,message:"Too many delivery checks."}),asyncHandler(async(req,res)=>{
 const id=Number(req.params.id),branch=Number(req.user?.branch_id||req.user?.default_branch_id);
 if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(branch)||branch<1)return res.status(400).json({message:"Invalid message or store."});
 const [rows]=await runQuery("SELECT id,status,provider,provider_message_id FROM sms_log WHERE id=? AND branch_id=? AND archived_at IS NULL LIMIT 1",[id,branch]);
 const log=rows[0];if(!log)return res.status(404).json({message:"SMS record not found."});
 if(String(log.provider||"").toLowerCase()!=="arkesel"||!log.provider_message_id)return res.status(409).json({message:"No Arkesel message reference is available. Delivery cannot be verified; do not automatically resend."});
 const reports=await fetchArkeselMessageReports({messageIds:[log.provider_message_id]});
 const interpretation=interpretArkeselReport(log.provider_message_id,reports.data?.[log.provider_message_id]);
 const update=await updateAutomaticStatus({log,interpretation});
 console.info("Manual SMS delivery check",JSON.stringify({log_id:id,status:update.final_status,report_status:interpretation.normalized_status,report_available:interpretation.has_report}));
 res.json({status:"success",delivery_status:update.final_status,message:interpretation.status_reason});
}));

router.get(
  "/logs",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = Number(req.user?.branch_id||req.user?.default_branch_id);
    if(!Number.isSafeInteger(branchId)||branchId<1)return res.status(400).json({status:"error",message:"Select a store first."});
    const limit = Math.min(Math.max(Math.trunc(Number(req.query.limit)||50),1),200);
    const offset = Math.min(Math.max(Math.trunc(Number(req.query.offset)||0),0),Number.MAX_SAFE_INTEGER);
    const view = cleanSmsHistoryView(req.query.view);
    const isAdmin = getUserRole(req) === "admin";

    if (["archived", "all"].includes(view) && !isAdmin) {
      return res.status(403).json({
        status: "error",
        message: "Only an administrator can view archived SMS history.",
      });
    }

    const archiveCondition =
      view === "archived"
        ? "sl.archived_at IS NOT NULL"
        : view === "all"
          ? "1 = 1"
          : "sl.archived_at IS NULL";

    const filters=[archiveCondition],params=[branchId];
    const status=String(req.query.status||"all"),type=String(req.query.type||"all"),q=String(req.query.q||"").trim().slice(0,120);
    if(status!=="all"){filters.push("sl.status = ?");params.push(status);}
    if(type!=="all"){filters.push("sl.sms_type = ?");params.push(type);}
    if(q){filters.push("(sl.recipient_phone LIKE ? OR sl.message LIKE ? OR sl.source_reference LIKE ? OR sl.provider_message_id LIKE ?)");params.push(...Array(4).fill("%"+q+"%"));}
    const from=String(req.query.from||""),to=String(req.query.to||"");
    if([from,to].some(d=>d&&!/^\d{4}-\d{2}-\d{2}$/.test(d))||(from&&to&&from>to))return res.status(400).json({status:"error",message:"Invalid date range."});
    if(from){filters.push("sl.created_at >= ?");params.push(from);}
    if(to){filters.push("sl.created_at < DATE_ADD(?,INTERVAL 1 DAY)");params.push(to);}
    const condition=filters.join(" AND ");
    const [countRows] = await runQuery(`SELECT COUNT(*) AS total_count FROM sms_log sl WHERE sl.branch_id = ? AND ${condition}`,params);
    const [statusRows]=await runQuery(`SELECT sl.status,COUNT(*) count,COALESCE(SUM(sl.estimated_credits),0) credits FROM sms_log sl WHERE sl.branch_id=? AND ${condition} GROUP BY sl.status`,params);

    const totalCount = Number(countRows[0]?.total_count || 0);

    const [logs] = await runQuery(
      `
        SELECT
          sl.id,
          sl.branch_id,
          b.branch_code,
          b.name AS branch_name,
          sl.recipient_phone,
          sl.message,
          sl.sms_type,
          sl.status,
          sl.provider,
          sl.sender_id,
          sl.provider_message_id,
          sl.provider_status,
          sl.status_reason,
          sl.segment_count,
          sl.estimated_credits,
          sl.retry_count,
          sl.original_log_id,
          sl.source_reference,
          sl.provider_response,
          sl.delivery_report_response,
          sl.sent_at,
          sl.submitted_at,
          sl.delivery_confirmed_at,
          sl.last_status_at,
          sl.archived_at,
          sl.archived_by,
          sl.archive_reason,
          sl.created_at,
          u.full_name AS sent_by_name,
          u.username AS sent_by_username,
          archive_user.full_name AS archived_by_name,
          archive_user.username AS archived_by_username
        FROM sms_log sl
        LEFT JOIN branches b ON sl.branch_id = b.id
        LEFT JOIN users u ON sl.sent_by = u.id
        LEFT JOIN users archive_user ON sl.archived_by = archive_user.id
        WHERE sl.branch_id = ?
          AND ${condition}
        ORDER BY sl.id DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      params
    );

    res.json({
      status: "success",
      branch_id: branchId,
      view,
      count: logs.length,
      total_count: totalCount,
      offset, limit, status_counts:statusRows,
      logs,
    });
  })
);

router.post(
  "/logs/archive",
  requireAuth,
  requireSmsHistoryAdmin,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const userId = getUserId(req);
    const confirmation = String(req.body?.confirmation || "")
      .trim()
      .toUpperCase();

    if (confirmation !== "CLEAR SMS HISTORY") {
      return res.status(400).json({
        status: "error",
        message: 'Type "CLEAR SMS HISTORY" to confirm.',
      });
    }

    const reason =
      String(req.body?.reason || "Cleared from the SMS Center")
        .trim()
        .slice(0, 255) || "Cleared from the SMS Center";

    const result = await updateSmsHistoryArchiveState({
      branchId,
      userId,
      archive: true,
      reason,
    });

    res.json({
      status: "success",
      branch_id: branchId,
      archived_count: result.affectedRows,
      message:
        result.affectedRows > 0
          ? `${result.affectedRows} SMS record(s) cleared from the active history and preserved in Archived History.`
          : "There are no active SMS records to clear.",
    });
  })
);

router.post(
  "/logs/restore",
  requireAuth,
  requireSmsHistoryAdmin,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const userId = getUserId(req);
    const confirmation = String(req.body?.confirmation || "")
      .trim()
      .toUpperCase();

    if (confirmation !== "RESTORE SMS HISTORY") {
      return res.status(400).json({
        status: "error",
        message: 'Type "RESTORE SMS HISTORY" to confirm.',
      });
    }

    const result = await updateSmsHistoryArchiveState({
      branchId,
      userId,
      archive: false,
      reason: "Restored from Archived SMS History",
    });

    res.json({
      status: "success",
      branch_id: branchId,
      restored_count: result.affectedRows,
      message:
        result.affectedRows > 0
          ? `${result.affectedRows} archived SMS record(s) restored to active history.`
          : "There are no archived SMS records to restore.",
    });
  })
);

router.post(
  "/logs/delete-archived",
  requireAuth,
  requireSmsHistoryAdmin,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const userId = getUserId(req);
    const confirmation = String(req.body?.confirmation || "")
      .trim()
      .toUpperCase();

    if (confirmation !== "DELETE ARCHIVED SMS") {
      return res.status(400).json({
        status: "error",
        message: 'Type "DELETE ARCHIVED SMS" to confirm permanent deletion.',
      });
    }

    const result = await permanentlyDeleteArchivedSmsHistory({
      branchId,
      userId,
    });

    res.json({
      status: "success",
      branch_id: branchId,
      deleted_count: result.affectedRows,
      deletion_summary: result.summary,
      message:
        result.affectedRows > 0
          ? `${result.affectedRows} archived SMS record(s) permanently deleted. A deletion summary remains in Activity Log.`
          : "There are no archived SMS records to delete.",
    });
  })
);
router.post(
  "/test",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);

    const phone = String(req.body.phone || "").trim();
    const message =
      cleanMessage(req.body.message) ||
      "CHALIN03 test SMS. Your SMS setup is working.";

    const result = await sendAndLogSms({
      branchId,
      phone,
      message,
      smsType: "other",
      sentBy,
      sourceReference: "sms-test",
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
    });
  })
);

router.post(
  "/receipt/:saleId",
  requireAuth,
  requireReceiptPermission,
  buildRateLimiter({windowMinutes:5,max:20,message:"Please wait before sending more receipt messages."}),
  asyncHandler(async (req, res) => {
    const branchId = Number(req.user.branch_id);
    const sentBy = getUserId(req);
    const saleId = Number(req.params.saleId);

    if (!Number.isInteger(saleId) || saleId <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid sale ID.",
      });
    }

    const [sales] = await runQuery(
      `
        SELECT
          s.id,
          s.branch_id,
          s.receipt_number,
          s.customer_name,
          s.customer_phone,
          s.subtotal,
          s.discount_amount,
          s.tax_amount,
          s.total,
          s.payment_type,
          s.amount_paid,
          s.balance,
          s.created_at,

          b.branch_code,
          b.name AS branch_name,
          b.location AS branch_location,

          st.business_name,
          st.business_phone,
          st.owner_phone,
          st.receipt_footer,

          u.full_name AS staff_name,
          u.username AS staff_username
        FROM sales s
        LEFT JOIN branches b ON s.branch_id = b.id
        LEFT JOIN settings st ON s.branch_id = st.branch_id
        LEFT JOIN users u ON s.staff_id = u.id
        WHERE s.id = ?
          AND s.branch_id = ?
        LIMIT 1
      `,
      [saleId, branchId]
    );

    if (sales.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "Sale not found in the selected branch.",
      });
    }

    const sale = sales[0];

    const [items] = await runQuery(
      `
        SELECT product_name, quantity, unit_price, line_total
        FROM sale_items
        WHERE sale_id = ?
        ORDER BY id ASC
      `,
      [saleId]
    );

    const customerPhone = sale.customer_phone;

    if (!customerPhone) {
      return res.status(400).json({
        status: "error",
        message: "Customer phone number is missing for this sale.",
      });
    }

    const itemSummary = items
      .slice(0, 4)
      .map((item) => {
        return `${item.product_name} x${item.quantity}=GHS ${formatMoney(
          item.line_total
        )}`;
      })
      .join("; ");

    const moreItemsText =
      items.length > 4 ? `; +${items.length - 4} more item(s)` : "";

    const businessName = sale.business_name || "Chalin 03 Company Limited";
    const branchCode = sale.branch_code || "MAIN";
    const receiptFooter = sale.receipt_footer || "Thank You For Coming";

    const receiptMessage = `${businessName}: Receipt ${sale.receipt_number}. Items: ${itemSummary}${moreItemsText}. Total: GHS ${formatMoney(
      sale.total
    )}. Paid: GHS ${formatMoney(sale.amount_paid)}. Balance: GHS ${formatMoney(
      sale.balance
    )}. Store: ${branchCode}. ${receiptFooter}`;

    const finalMessage = truncateMessage(receiptMessage, 480);

    const result = await sendAndLogSms({
      branchId,
      phone: customerPhone,
      message: finalMessage,
      smsType: "receipt",
      sentBy,
      sourceReference: `sale:${saleId}`,
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
      sms_message: finalMessage,
    });
  })
);

router.post(
  "/debt/:debtId",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);
    const debtId = Number(req.params.debtId);

    if (!Number.isInteger(debtId) || debtId <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid debt ID.",
      });
    }

    const [debts] = await runQuery(
      `
        SELECT
          d.id,
          d.branch_id,
          d.sale_id,
          d.customer_id,
          d.customer_name,
          d.customer_phone,
          d.amount_owed,
          d.amount_paid,
          d.balance,
          d.status,
          d.due_date,
          d.created_at,
          d.updated_at,

          b.branch_code,
          b.name AS branch_name,
          b.location AS branch_location,

          st.business_name,
          st.business_phone,
          st.owner_phone,
          st.receipt_footer
        FROM debts d
        LEFT JOIN branches b ON d.branch_id = b.id
        LEFT JOIN settings st ON d.branch_id = st.branch_id
        WHERE d.id = ?
          AND d.branch_id = ?
        LIMIT 1
      `,
      [debtId, branchId]
    );

    if (debts.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "Debt record not found in the selected branch.",
      });
    }

    const debt = debts[0];

    if (String(debt.status || "").toLowerCase() === "paid") {
      return res.status(400).json({
        status: "error",
        message: "This debt is already marked as paid.",
      });
    }

    if (Number(debt.balance || 0) <= 0) {
      return res.status(400).json({
        status: "error",
        message: "This debt has no outstanding balance.",
      });
    }

    if (!debt.customer_phone) {
      return res.status(400).json({
        status: "error",
        message: "Customer phone number is missing for this debt.",
      });
    }

    const businessName = debt.business_name || "Chalin 03 Company Limited";
    const branchCode = debt.branch_code || "MAIN";
    const customerName = debt.customer_name || "Customer";
    const balance = formatMoney(debt.balance);
    const ownerPhone = debt.owner_phone || "";
    const branchName = debt.branch_name || "Chalin 03";

    const dueDateText = debt.due_date
      ? ` Due date: ${new Date(debt.due_date).toLocaleDateString("en-GB")}.`
      : "";

    const contactText = ownerPhone
      ? ` Contact ${ownerPhone} for payment.`
      : "";

    const debtMessage = `${businessName}: Dear ${customerName}, your outstanding balance is GHS ${balance} at ${branchName} (${branchCode}). Please make payment.${dueDateText}${contactText} Thank you.`;

    const finalMessage = truncateMessage(debtMessage, 480);

    const result = await sendAndLogSms({
      branchId,
      phone: debt.customer_phone,
      message: finalMessage,
      smsType: "debt_reminder",
      sentBy,
      sourceReference: `debt:${debtId}`,
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
      sms_message: finalMessage,
    });
  })
);

router.post(
  "/low-stock/product/:productId",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);
    const productId = Number(req.params.productId);

    if (!Number.isInteger(productId) || productId <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid product ID.",
      });
    }

    const [products] = await runQuery(
      `
        SELECT
          p.id,
          p.branch_id,
          p.name,
          p.barcode,
          p.category,
          p.size,
          p.quantity,
          p.low_stock_threshold,

          b.branch_code,
          b.name AS branch_name,
          b.location AS branch_location,

          st.business_name,
          st.business_phone,
          st.owner_phone
        FROM products p
        LEFT JOIN branches b ON p.branch_id = b.id
        LEFT JOIN settings st ON p.branch_id = st.branch_id
        WHERE p.id = ?
          AND p.branch_id = ?
        LIMIT 1
      `,
      [productId, branchId]
    );

    if (products.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "Product not found in the selected branch.",
      });
    }

    const product = products[0];
    const quantity = Number(product.quantity || 0);
    const threshold = Number(product.low_stock_threshold || 0);

    if (threshold > 0 && quantity > threshold) {
      return res.status(400).json({
        status: "error",
        message: "This product is not currently below its low-stock threshold.",
      });
    }

    const alertPhone = firstValidGhanaPhone(
      req.body.phone,
      product.owner_phone,
      product.business_phone
    );

    if (!alertPhone) {
      return res.status(400).json({
        status: "error",
        message:
          "No valid alert phone number found. Add owner phone in settings or provide phone in the request.",
      });
    }

    const businessName = product.business_name || "Chalin 03 Company Limited";
    const branchCode = product.branch_code || "MAIN";
    const branchName = product.branch_name || "Chalin 03";

    const productDetails = [
      product.name,
      product.size ? `Size: ${product.size}` : "",
      product.category ? `Category: ${product.category}` : "",
      product.barcode ? `Barcode: ${product.barcode}` : "",
    ]
      .filter(Boolean)
      .join(", ");

    const lowStockMessage = `${businessName}: Low stock alert for ${branchName} (${branchCode}). ${productDetails} has only ${quantity} left. Threshold: ${threshold}. Please restock soon.`;

    const finalMessage = truncateMessage(lowStockMessage, 480);

    const result = await sendAndLogSms({
      branchId,
      phone: alertPhone,
      message: finalMessage,
      smsType: "low_stock",
      sentBy,
      sourceReference: `product:${productId}`,
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
      sms_message: finalMessage,
      product,
    });
  })
);

router.post(
  "/low-stock/all",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);

    const [branchSettings] = await runQuery(
      `
        SELECT
          b.id AS branch_id,
          b.branch_code,
          b.name AS branch_name,
          b.location AS branch_location,

          st.business_name,
          st.business_phone,
          st.owner_phone
        FROM branches b
        LEFT JOIN settings st ON b.id = st.branch_id
        WHERE b.id = ?
        LIMIT 1
      `,
      [branchId]
    );

    const settings = branchSettings[0] || {};

    const [lowStockProducts] = await runQuery(
      `
        SELECT
          id,
          name,
          barcode,
          category,
          size,
          quantity,
          low_stock_threshold
        FROM products
        WHERE branch_id = ?
          AND low_stock_threshold IS NOT NULL
          AND quantity <= low_stock_threshold
        ORDER BY quantity ASC, name ASC
      `,
      [branchId]
    );

    if (lowStockProducts.length === 0) {
      return res.json({
        status: "success",
        message: "No low-stock products found in the selected branch.",
        branch_id: branchId,
        count: 0,
        products: [],
      });
    }

    const alertPhone = firstValidGhanaPhone(
      req.body.phone,
      settings.owner_phone,
      settings.business_phone
    );

    if (!alertPhone) {
      return res.status(400).json({
        status: "error",
        message:
          "No valid alert phone number found. Add owner phone in settings or provide phone in the request.",
      });
    }

    const businessName = settings.business_name || "Chalin 03 Company Limited";
    const branchCode = settings.branch_code || "MAIN";
    const branchName = settings.branch_name || "Chalin 03";

    const productSummary = lowStockProducts
      .slice(0, 8)
      .map((product) => {
        return `${product.name}: ${Number(product.quantity || 0)}/${Number(
          product.low_stock_threshold || 0
        )}`;
      })
      .join("; ");

    const moreText =
      lowStockProducts.length > 8
        ? `; +${lowStockProducts.length - 8} more product(s)`
        : "";

    const lowStockMessage = `${businessName}: Low stock alert for ${branchName} (${branchCode}). ${lowStockProducts.length} product(s) need attention: ${productSummary}${moreText}. Please restock soon.`;

    const finalMessage = truncateMessage(lowStockMessage, 480);

    const result = await sendAndLogSms({
      branchId,
      phone: alertPhone,
      message: finalMessage,
      smsType: "low_stock",
      sentBy,
      sourceReference: `low-stock-all:${branchId}:${getTodayDateText()}`,
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
      sms_message: finalMessage,
      branch_id: branchId,
      count: lowStockProducts.length,
      products: lowStockProducts,
    });
  })
);

router.post(
  "/daily-summary",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);
    const { dateText } = getDateRange(req.body.date || req.query.date);

    const [branchSettings] = await runQuery(
      `
        SELECT
          b.id AS branch_id,
          b.branch_code,
          b.name AS branch_name,
          b.location AS branch_location,
          st.business_name,
          st.business_phone,
          st.owner_phone
        FROM branches b
        LEFT JOIN settings st ON b.id = st.branch_id
        WHERE b.id = ?
        LIMIT 1
      `,
      [branchId]
    );

    const settings = branchSettings[0] || {};
    const alertPhone = firstValidGhanaPhone(
      req.body.phone,
      settings.owner_phone,
      settings.business_phone
    );

    if (!alertPhone) {
      return res.status(400).json({
        status: "error",
        message:
          "No valid phone number found for daily summary. Add owner phone in settings or provide phone in the request.",
      });
    }

    const [closingRows] = await runQuery(
      `
        SELECT
          dc.id,
          dc.closing_date,
          dc.sales_count,
          dc.sales_total,
          dc.sales_received,
          dc.debt_payment_count,
          dc.debt_payments_total,
          dc.expenses_count,
          dc.expenses_total,
          dc.expected_cash,
          dc.expected_momo,
          dc.expected_bank,
          dc.expected_other,
          dc.expected_total,
          dc.cash_counted,
          dc.momo_counted,
          dc.bank_counted,
          dc.other_counted,
          dc.total_counted,
          dc.difference_total,
          dc.verification_status,
          dc.stale_after_close,
          dc.closed_at,
          u.full_name AS closed_by_name
        FROM daily_closings dc
        LEFT JOIN users u ON dc.closed_by = u.id
        WHERE dc.branch_id = ?
          AND dc.closing_date = ?
        LIMIT 1
      `,
      [branchId, dateText]
    );

    if (closingRows.length === 0) {
      return res.status(409).json({
        status: "error",
        message:
          "Complete Daily Closing for this store and date before sending the official boss summary SMS.",
      });
    }

    const closing = closingRows[0];
    const businessName = settings.business_name || "Chalin 03 Company Limited";
    const branchCode = settings.branch_code || "MAIN";
    const branchName = settings.branch_name || "Chalin 03";

    const dailySummaryMessage = `${businessName}: Official Daily Closing ${branchName} (${branchCode}) ${dateText}. Sales GHS ${formatMoney(
      closing.sales_total
    )}; received at sale GHS ${formatMoney(
      closing.sales_received
    )}; debt collected GHS ${formatMoney(
      closing.debt_payments_total
    )}; expenses GHS ${formatMoney(
      closing.expenses_total
    )}. Expected C ${formatMoney(closing.expected_cash)}, M ${formatMoney(
      closing.expected_momo
    )}, B ${formatMoney(closing.expected_bank)}, O ${formatMoney(
      closing.expected_other
    )}; counted GHS ${formatMoney(
      closing.total_counted
    )}; variance GHS ${formatMoney(
      closing.difference_total
    )}. Closed by ${closing.closed_by_name || "Manager"}.`;

    const finalMessage = truncateMessage(dailySummaryMessage, 480);
    const result = await sendAndLogSms({
      branchId,
      phone: alertPhone,
      message: finalMessage,
      smsType: "daily_summary",
      sentBy,
      sourceReference: `daily-closing:${closing.id}`,
    });

    const statusCode = smsResultHttpStatus(result);

    return res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      result,
      sms_message: finalMessage,
      summary: {
        ...closing,
        branch_id: branchId,
        branch_code: branchCode,
        branch_name: branchName,
      },
    });
  })
);

router.post(
  "/custom",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);

    const targetType = String(req.body.target_type || "").toLowerCase();
    const message = cleanMessage(req.body.message);
    const smsType = req.body.sms_type || "other";
    const customerIds = cleanCustomerIds(req.body.customer_ids);
    const manualPhone = String(req.body.phone || "").trim();

    const config = getSmsConfig();
    const isLiveSmsMode =
      Boolean(config.enabled) &&
      String(config.provider || "mock").toLowerCase() !== "mock";

    const confirmLiveBulk =
      req.body.confirm_live_bulk === true ||
      String(req.body.confirm_live_bulk || "").toLowerCase() === "true";

    const confirmText = String(req.body.confirm_text || "")
      .trim()
      .toUpperCase();

    if (!message) {
      return res.status(400).json({
        status: "error",
        message: "Type the SMS message before sending.",
      });
    }

    if (message.length > 480) {
      return res.status(400).json({
        status: "error",
        message: "SMS message is too long. Keep it under 480 characters.",
      });
    }

    if (targetType === "all" && isLiveSmsMode) {
      if (!confirmLiveBulk || confirmText !== LIVE_BULK_CONFIRMATION_TEXT) {
        return res.status(400).json({
          status: "error",
          message: `Live bulk SMS is locked for safety. Tick the confirmation box and type ${LIVE_BULK_CONFIRMATION_TEXT} before sending to all customers.`,
          requires_confirmation: true,
          confirmation_text: LIVE_BULK_CONFIRMATION_TEXT,
        });
      }
    }

    let recipients = [];

    if (targetType === "single") {
      if (!manualPhone) {
        return res.status(400).json({
          status: "error",
          message: "Enter a phone number for single SMS.",
        });
      }

      recipients = [
        {
          id: null,
          name: "Manual Recipient",
          phone: manualPhone,
        },
      ];
    } else if (targetType === "selected") {
      if (customerIds.length === 0) {
        return res.status(400).json({
          status: "error",
          message: "Select at least one customer.",
        });
      }

      const placeholders = customerIds.map(() => "?").join(", ");

      const [customers] = await runQuery(
        `
          SELECT id, name, phone, location
          FROM customers
          WHERE branch_id = ?
            AND id IN (${placeholders})
            AND phone IS NOT NULL
            AND TRIM(phone) <> ''
          ORDER BY name ASC, id DESC
        `,
        [branchId, ...customerIds]
      );

      recipients = customers;
    } else if (targetType === "all") {
      const [customers] = await runQuery(
        `
          SELECT id, name, phone, location
          FROM customers
          WHERE branch_id = ?
            AND phone IS NOT NULL
            AND TRIM(phone) <> ''
          ORDER BY name ASC, id DESC
        `,
        [branchId]
      );

      recipients = customers;
    } else {
      return res.status(400).json({
        status: "error",
        message: "Invalid target type. Use single, selected, or all.",
      });
    }

    const maxBulkRecipients = Math.max(
      Number(process.env.SMS_MAX_BULK_RECIPIENTS || 200),
      1
    );

    const uniqueRecipients = [];
    const phoneTracker = new Set();

    for (const recipient of recipients) {
      const normalizedPhone = normalizeGhanaPhone(recipient.phone);

      if (!normalizedPhone) {
        continue;
      }

      if (phoneTracker.has(normalizedPhone)) {
        continue;
      }

      phoneTracker.add(normalizedPhone);

      uniqueRecipients.push({
        ...recipient,
        normalized_phone: normalizedPhone,
      });
    }

    if (uniqueRecipients.length === 0) {
      return res.status(400).json({
        status: "error",
        message: "No valid customer phone numbers found.",
      });
    }

    if (uniqueRecipients.length > maxBulkRecipients) {
      return res.status(400).json({
        status: "error",
        message: `Too many recipients. Maximum allowed at once is ${maxBulkRecipients}.`,
      });
    }

    const results = [];

    for (const recipient of uniqueRecipients) {
      const result = await sendAndLogSms({
        branchId,
        phone: recipient.normalized_phone,
        message,
        smsType,
        sentBy,
        sourceReference: recipient.id
          ? `customer:${recipient.id}`
          : `manual:${Date.now()}`,
      });

      results.push({
        customer_id: recipient.id,
        customer_name: recipient.name,
        ...result,
      });
    }

    const deliveredCount = results.filter(
      (result) => result.status === "delivered"
    ).length;
    const acceptedCount = results.filter(
      (result) => result.status === "accepted"
    ).length;
    const unknownCount = results.filter(
      (result) => result.status === "delivery_unknown"
    ).length;
    const failedCount = results.filter(
      (result) => result.status === "failed"
    ).length;
    const submittedCount = deliveredCount + acceptedCount + unknownCount;
    const estimatedCredits = results.reduce(
      (total, result) => total + Number(result.estimated_credits || 0),
      0
    );

    const responseStatus =
      failedCount === results.length
        ? "error"
        : failedCount > 0
        ? "partial"
        : deliveredCount === results.length
        ? "success"
        : "accepted";

    res.status(failedCount === results.length ? 400 : deliveredCount === results.length ? 200 : 202).json({
      status: responseStatus,
      message: `SMS submission completed. Accepted: ${acceptedCount}. Delivered: ${deliveredCount}. Delivery unknown: ${unknownCount}. Failed: ${failedCount}.`,
      branch_id: branchId,
      total_recipients: results.length,
      submitted_count: submittedCount,
      sent_count: submittedCount,
      accepted_count: acceptedCount,
      delivered_count: deliveredCount,
      delivery_unknown_count: unknownCount,
      failed_count: failedCount,
      estimated_credits: estimatedCredits,
      results,
    });
  })
);

router.post(
  "/retry/:logId",
  requireAuth,
  requireSmsPermission,
  asyncHandler(async (req, res) => {
    const branchId = getBranchId(req);
    const sentBy = getUserId(req);
    const logId = Number(req.params.logId);

    if (!Number.isInteger(logId) || logId <= 0) {
      return res.status(400).json({
        status: "error",
        message: "Invalid SMS log ID.",
      });
    }

    const [logs] = await runQuery(
      `
        SELECT
          id,
          branch_id,
          recipient_phone,
          message,
          sms_type,
          status,
          provider_message_id,
          retry_count,
          original_log_id,
          source_reference,
          archived_at,
          created_at
        FROM sms_log
        WHERE id = ?
          AND branch_id = ?
        LIMIT 1
      `,
      [logId, branchId]
    );

    if (logs.length === 0) {
      return res.status(404).json({
        status: "error",
        message: "SMS log not found in the selected branch.",
      });
    }

    const originalLog = logs[0];
    if(originalLog.archived_at||originalLog.sms_type==="security_alert"||/staff-account|invitation|otp|authenticator/i.test(String(originalLog.source_reference||"")))return res.status(409).json({status:"error",message:"Archived or security messages cannot be resent from history. Use the original account workflow."});

    const retryableStatuses = new Set(["failed", "undelivered", "expired"]);
    const originalStatus = String(originalLog.status || "").toLowerCase();

    if (!retryableStatuses.has(originalStatus)) {
      return res.status(400).json({
        status: "error",
        message:
          originalStatus === "accepted" || originalStatus === "delivery_unknown"
            ? "This SMS may already have used credit. Check the provider dashboard before retrying; accepted or unknown submissions are blocked from automatic resend."
            : "Only failed, undelivered, or expired SMS messages can be retried.",
      });
    }

    if (!originalLog.recipient_phone) {
      return res.status(400).json({
        status: "error",
        message: "This SMS log has no phone number to retry.",
      });
    }

    if (!originalLog.message) {
      return res.status(400).json({
        status: "error",
        message: "This SMS log has no message to retry.",
      });
    }

    const result = await sendAndLogSms({
      branchId,
      phone: originalLog.recipient_phone,
      message: originalLog.message,
      smsType: originalLog.sms_type || "other",
      sentBy,
      sourceReference: `retry:${originalLog.id}`,
      originalLogId: originalLog.original_log_id || originalLog.id,
      retryCount: Number(originalLog.retry_count || 0) + 1,
    });

    const statusCode = smsResultHttpStatus(result);

    res.status(statusCode).json({
      status: smsResultApiStatus(result),
      message: smsResultMessage(result),
      original_log_id: originalLog.id,
      result,
    });
  })
);

router.use("/finance-campaign", require("./financeCampaignSmsRoutes"));

module.exports = router;