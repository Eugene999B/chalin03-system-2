const jwt = require("jsonwebtoken");
const { resolveStaffBearer } = require("../services/staffCookieSession");

const { pool } = require("../config/db");
const { validateSession } = require("../services/accountSessionService");
const { resolveEffectivePermissions } = require("../services/permissionOverrideService");
const {
  validateUserCategoryAccess,
} = require("../services/categoryIsolationService");
const {
  requireSparePartsBranchContext,
} = require("./sparePartsBranchContextMiddleware");
const { isOriginalSystemAdministrator } = require("../security/systemAdminIdentity");

const { installProductCostPrivacy, restrictedProductCostRoute } = require("../security/productCostPrivacy");

const tableColumnCache = new Map();

async function hasColumn(tableName, columnName) {
  const cacheKey = `${tableName}.${columnName}`;

  if (tableColumnCache.has(cacheKey)) {
    return tableColumnCache.get(cacheKey);
  }

  try {
    const [rows] = await pool.query(
      `SELECT COLUMN_NAME
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = ?
         AND COLUMN_NAME = ?
       LIMIT 1`,
      [tableName, columnName]
    );
    const exists = rows.length > 0;
    tableColumnCache.set(cacheKey, exists);
    return exists;
  } catch (error) {
    // An unavailable database is NOT proof that a column is absent.
    // Never permanently cache a false schema result during an outage.
    throw error;
  }
}

async function loadUserSecurityState(userId) {
  const hasTokenVersion = await hasColumn("users", "token_version");
  const hasActive = await hasColumn("users", "is_active");
  const hasPrimaryWorkspace = await hasColumn("users", "primary_workspace_code");
  const hasCategoryStatus = await hasColumn("users", "category_assignment_status");
  const hasCategoryConflict = await hasColumn("users", "category_conflict_reason");

  const [rows] = await pool.query(
    `SELECT
       id,
       username,
       role,
       ${hasActive ? "is_active" : "TRUE AS is_active"},
       ${hasTokenVersion ? "token_version" : "0 AS token_version"},
       ${hasPrimaryWorkspace ? "primary_workspace_code" : "NULL AS primary_workspace_code"},
       ${hasCategoryStatus ? "category_assignment_status" : "'assigned' AS category_assignment_status"},
       ${hasCategoryConflict ? "category_conflict_reason" : "NULL AS category_conflict_reason"}
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );

  return rows[0] || null;
}

function requiresExportStoreContext(req, user) {
  return (
    String(user?.workspace_code || "").trim().toLowerCase() === "spare_parts" &&
    String(req.baseUrl || "") === "/api/exports"
  );
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        status: "error",
        code: "AUTHENTICATION_REQUIRED",
        message: "Access denied. No token provided.",
        request_id: req.requestId || null,
      });
    }

    if (!process.env.JWT_SECRET) {
      return res.status(503).json({
        status: "error",
        code: "JWT_SECRET_MISSING",
        message: "Authentication is not configured.",
        request_id: req.requestId || null,
      });
    }

    const transport = resolveStaffBearer(req, authHeader.split(" ")[1]);
    const token = transport.token;
    if (!token) return res.status(401).json({ status: "error", code: "INVALID_TOKEN", message: "Your secure browser session is no longer active. Please login again." });
    req.staffCookieSession = transport.cookie;
    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({
        status: "error",
        code: "INVALID_TOKEN",
        message: "Invalid or expired token.",
        request_id: req.requestId || null,
      });
    }
    const state = await loadUserSecurityState(decoded.id);

    if (!state) {
      return res.status(401).json({
        status: "error",
        code: "TOKEN_REVOKED",
        message: "Invalid or expired token.",
        request_id: req.requestId || null,
      });
    }

    if (!Boolean(Number(state.is_active))) {
      return res.status(403).json({
        status: "error",
        code: "ACCOUNT_DISABLED",
        message: "This account has been disabled. Please contact the administrator.",
        request_id: req.requestId || null,
      });
    }

    const tokenVersion = Number(decoded.token_version || 0);
    const currentTokenVersion = Number(state.token_version || 0);

    if (tokenVersion !== currentTokenVersion) {
      return res.status(401).json({
        status: "error",
        code: "TOKEN_REVOKED",
        message: "Invalid or expired token.",
        request_id: req.requestId || null,
      });
    }

    const categoryAccess = await validateUserCategoryAccess({
      user: { ...decoded, ...state },
      workspaceCode: decoded.workspace_code,
    });

    if (!categoryAccess.ok) {
      return res.status(categoryAccess.statusCode || 403).json({
        status: "error",
        code: categoryAccess.code || "CATEGORY_ACCESS_DENIED",
        message: categoryAccess.message,
        request_id: req.requestId || null,
      });
    }

    const sessionState = await validateSession({
      userId: decoded.id,
      sessionId: decoded.session_id,
    });

    if (!sessionState.ok) {
      return res.status(sessionState.statusCode || 401).json({
        status: "error",
        code: sessionState.code || "SESSION_REVOKED",
        message:
          sessionState.message ||
          "Your secure session is no longer active. Please login again.",
        request_id: req.requestId || null,
      });
    }

    req.user = {
      ...decoded,
      // Security-sensitive identity and permission fields always come from
      // current server-side state after JWT verification, never from stale
      // token claims alone.
      id: state.id,
      username: state.username,
      role: state.role,
      workspace_code: categoryAccess.workspaceCode,
      workspace_role: categoryAccess.workspaceRole || state.role,
      primary_workspace_code: state.primary_workspace_code || null,
      category_assignment_status: state.category_assignment_status || null,
      category_conflict_reason: state.category_conflict_reason || null,
      is_original_system_administrator: isOriginalSystemAdministrator({ ...decoded, ...state }),
      token_version: currentTokenVersion,
      session_id: sessionState.session.session_id,
    };
    req.user.effective_permissions = await resolveEffectivePermissions(req.user);
    installProductCostPrivacy(req, res);
    if (restrictedProductCostRoute(req)) {
      return res.status(403).json({ status: "error", code: "PRODUCT_COST_RESTRICTED", message: "This cost-related operation is restricted to administrators." });
    }

    if (requiresExportStoreContext(req, req.user)) {
      return requireSparePartsBranchContext(req, res, next);
    }

    return next();
  } catch (error) {
    // Fail closed when session storage, security-state or permission checks
    // cannot reach MySQL. A database timeout is NOT an invalid JWT, and a
    // false 401 makes the browser erase a freshly authenticated session.
    console.error("Authentication verification unavailable:", error?.code || error?.message);
    return res.status(503).json({
      status: "error",
      code: "AUTH_VERIFICATION_UNAVAILABLE",
      message: "Secure session verification is temporarily unavailable. Please retry shortly.",
      request_id: req.requestId || null,
    });
  }
}

module.exports = {
  loadUserSecurityState,
  requireAuth,
  requiresExportStoreContext,
};