import { useEffect, useMemo, useState } from "react";
import axiosClient from "../api/axiosClient";
import { useAuth } from "../context/AuthContext";
import CustomerCreditApprovalPanel from "../components/CustomerCreditApprovalPanel";

const REQUEST_AREA_OPTIONS = [
  { value: "", label: "All Areas" },
  { value: "sale", label: "Sale" },
  { value: "expense", label: "Expense" },
  { value: "debt_payment", label: "Debt Payment" },
  { value: "stock", label: "Stock" },
  { value: "stock_adjustment", label: "Stock Adjustment" },
  { value: "stock_transfer", label: "Stock Transfer" },
  { value: "product_ledger", label: "Stock Movement Ledger" },
  { value: "purchase", label: "Purchase" },
  { value: "return", label: "Return" },
  { value: "daily_closing", label: "Daily Closing" },
  { value: "sms", label: "SMS" },
  { value: "backup_restore", label: "Backup / Restore" },
  { value: "maintenance", label: "Maintenance Clear Data" },
  { value: "audit_signoff", label: "Audit Sign-Off" },
  { value: "audit_reapproval", label: "Audit Re-Approval" },
  { value: "reports", label: "Reports / Exports" },
  { value: "other", label: "Other" },
];

const AREA_LABELS = REQUEST_AREA_OPTIONS.reduce((labels, option) => {
  if (option.value) {
    labels[option.value] = option.label;
  }

  return labels;
}, {});

function cleanArea(value) {
  return String(value || "other").toLowerCase();
}

export default function AuditUnlockRequestsPage() {
  const { user, branchId, branchCode, branchName, branchLocation } = useAuth();
  const role = String(user?.role || "").toLowerCase();

  const currentStoreCode =
    branchCode ||
    user?.branch_code ||
    user?.selected_branch?.branch_code ||
    user?.selected_branch?.code ||
    "STORE";

  const currentStoreName =
    branchName ||
    user?.branch_name ||
    user?.selected_branch?.branch_name ||
    user?.selected_branch?.name ||
    "Selected Store";

  const currentStoreLocation =
    branchLocation ||
    user?.branch_location ||
    user?.selected_branch?.branch_location ||
    user?.selected_branch?.location ||
    "";

  const [requests, setRequests] = useState([]);
  const [summary, setSummary] = useState({
    total_requests: 0,
    pending_count: 0,
    approved_count: 0,
    rejected_count: 0,
    cancelled_count: 0,
  });

  const [statusFilter, setStatusFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [search, setSearch] = useState("");

  const [selectedRequest, setSelectedRequest] = useState(null);
  const [reviewStatus, setReviewStatus] = useState("approved");
  const [reviewNotes, setReviewNotes] = useState("");
  const [unlockPeriod, setUnlockPeriod] = useState(true);

  const [loading, setLoading] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const canReview = role === "admin" || role === "manager";

  function formatDate(value) {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "-";

    return date.toLocaleDateString();
  }

  function formatDateTime(value) {
    if (!value) return "-";

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return "-";

    return date.toLocaleString();
  }

  function formatStatus(value) {
    const cleanValue = String(value || "").toLowerCase();

    const statuses = {
      pending: "Pending Review",
      approved: "Approved",
      rejected: "Rejected",
      cancelled: "Cancelled",
    };

    return statuses[cleanValue] || value || "-";
  }

  function getStatusStyle(value) {
    const cleanValue = String(value || "").toLowerCase();

    if (cleanValue === "approved") {
      return {
        background: "#dcfce7",
        color: "#166534",
        border: "1px solid #bbf7d0",
      };
    }

    if (cleanValue === "rejected") {
      return {
        background: "#fee2e2",
        color: "#991b1b",
        border: "1px solid #fecaca",
      };
    }

    if (cleanValue === "cancelled") {
      return {
        background: "#f1f5f9",
        color: "#475569",
        border: "1px solid #cbd5e1",
      };
    }

    return {
      background: "#fef9c3",
      color: "#854d0e",
      border: "1px solid #fde68a",
    };
  }

  function formatArea(value) {
    const cleanValue = cleanArea(value);
    return AREA_LABELS[cleanValue] || value || "-";
  }

  function getAreaStyle(value) {
    const cleanValue = cleanArea(value);

    if (["stock", "stock_adjustment", "stock_transfer", "product_ledger"].includes(cleanValue)) {
      return {
        background: "#ecfdf5",
        color: "#047857",
        border: "1px solid #bbf7d0",
      };
    }

    if (["sms", "backup_restore", "maintenance"].includes(cleanValue)) {
      return {
        background: "#fff7ed",
        color: "#9a3412",
        border: "1px solid #fed7aa",
      };
    }

    if (["audit_signoff", "audit_reapproval", "reports"].includes(cleanValue)) {
      return {
        background: "#eef2ff",
        color: "#3730a3",
        border: "1px solid #c7d2fe",
      };
    }

    return {
      background: "#eff6ff",
      color: "#1d4ed8",
      border: "1px solid #bfdbfe",
    };
  }

  function getAreaReviewGuide(value) {
    const cleanValue = cleanArea(value);

    const guides = {
      sale: "Check receipt number, customer, payment type, amount paid, balance, staff, date and stock reduction before approving.",
      expense: "Check expense date, branch, category, amount, note and supporting evidence before approving.",
      debt_payment: "Check customer balance, payment amount, receipt and whether the debt record still matches the customer statement.",
      stock: "Check the stock item, quantity before/after, reason and whether the change should have been a sale, purchase, return or transfer instead.",
      stock_adjustment: "Check damaged, lost, physical count or wrong-entry reason. Too many manual adjustments should be questioned.",
      stock_transfer: "Check transfer request, approval, dispatch, receive quantity and the two stores involved before reopening the period.",
      product_ledger: "The stock movement ledger is calculated from sales, purchases, returns, stock adjustments and stock transfers. Correct the source record, not a separate ledger table.",
      purchase: "Check supplier, purchase date, received branch, item quantity, cost and payment before approving.",
      return: "Check returned item, sale reference, customer, quantity, refund impact and whether stock should return to the same branch.",
      daily_closing: "Check expected cash, MoMo, bank, credit, expenses and counted amounts for the selected store.",
      sms: "Check the SMS log, recipient, message type, failed reason, provider response and whether the message should be retried.",
      backup_restore: "Check who created or restored the backup, the date, reason, and whether management approved the system-wide action.",
      maintenance: "Maintenance clear-data actions are system-wide and dangerous. Confirm management approval and backup before approving any correction.",
      audit_signoff: "Check whether the period was approved, reviewed or rejected and whether a new sign-off or re-approval is required after correction.",
      audit_reapproval: "Check the approved unlock request, correction reason and re-approval notes before closing the audit trail.",
      reports: "Check report filters, selected store, dates and exports used by management or accountant before approving.",
      other: "Check the reason carefully, confirm the affected records and write clear review notes.",
    };

    return guides[cleanValue] || guides.other;
  }

  function makeSafeFileName(value) {
    return String(value || "store")
      .replace(/[^a-z0-9]/gi, "-")
      .replace(/-+/g, "-")
      .toLowerCase();
  }

  function getRequestStoreCode(request) {
    return request?.branch_code || request?.store_code || currentStoreCode;
  }

  function getRequestStoreName(request) {
    return request?.branch_name || request?.store_name || currentStoreName;
  }

  function getRequestStoreLocation(request) {
    return (
      request?.branch_location ||
      request?.store_location ||
      currentStoreLocation
    );
  }

  function getFriendlyApiError(error, fallbackMessage) {
    return error?.response?.data?.message || fallbackMessage;
  }

  async function loadUnlockRequests(customFilters = null) {
    setLoading(true);
    setError("");

    const filters = customFilters || {
      status: statusFilter,
      search,
    };

    try {
      const response = await axiosClient.get("/audit-unlock-requests", {
        params: filters,
      });

      setRequests(response.data.requests || []);
      setSummary(response.data.summary || {});
    } catch (error) {
      setError(
        getFriendlyApiError(
          error,
          "Failed to load audit unlock requests. Make sure you are admin or manager."
        )
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadUnlockRequests({
      status: "",
      search: "",
    });
    // Reload unlock requests when the selected store changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  const displayedRequests = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();

    return requests.filter((request) => {
      const requestStatus = String(request.status || "").toLowerCase();
      const requestArea = cleanArea(request.request_area);

      const matchesStatus = !statusFilter || requestStatus === statusFilter;
      const matchesArea = !areaFilter || requestArea === areaFilter;

      const searchableText = [
        request.id,
        getRequestStoreCode(request),
        getRequestStoreName(request),
        request.status,
        request.period_label,
        request.period_start,
        request.period_end,
        formatArea(request.request_area),
        request.request_area,
        request.requested_action,
        request.reason,
        request.requested_by_name,
        request.requested_by_username,
        request.reviewed_by_name,
        request.reviewed_by_username,
        request.review_notes,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      const matchesSearch = !cleanSearch || searchableText.includes(cleanSearch);

      return matchesStatus && matchesArea && matchesSearch;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requests, statusFilter, areaFilter, search, currentStoreCode, currentStoreName]);

  const pendingRequests = useMemo(() => {
    return requests.filter(
      (request) => String(request.status || "").toLowerCase() === "pending"
    );
  }, [requests]);

  const localSummary = useMemo(() => {
    const total = displayedRequests.length;
    const pending = displayedRequests.filter(
      (request) => String(request.status || "").toLowerCase() === "pending"
    ).length;
    const approved = displayedRequests.filter(
      (request) => String(request.status || "").toLowerCase() === "approved"
    ).length;
    const rejected = displayedRequests.filter(
      (request) => String(request.status || "").toLowerCase() === "rejected"
    ).length;
    const stockRelated = displayedRequests.filter((request) =>
      ["stock", "stock_adjustment", "stock_transfer", "product_ledger"].includes(
        cleanArea(request.request_area)
      )
    ).length;
    const smsRelated = displayedRequests.filter(
      (request) => cleanArea(request.request_area) === "sms"
    ).length;
    const systemRelated = displayedRequests.filter((request) =>
      ["backup_restore", "maintenance", "audit_signoff", "audit_reapproval"].includes(
        cleanArea(request.request_area)
      )
    ).length;

    return {
      total,
      pending,
      approved,
      rejected,
      stockRelated,
      smsRelated,
      systemRelated,
    };
  }, [displayedRequests]);

  function openReviewModal(request, status) {
    if(role==="manager"&&(!Number(request.requested_by)||Number(request.requested_by)===Number(user?.id))){setError("Another manager or administrator must review your request.");return;}
    setMessage("");
    setError("");
    setSelectedRequest({
      ...request,
      branch_code: getRequestStoreCode(request),
      branch_name: getRequestStoreName(request),
      branch_location: getRequestStoreLocation(request),
    });
    setReviewStatus(status);
    setReviewNotes("");
    setUnlockPeriod(status === "approved");
  }

  function closeReviewModal() {
    setSelectedRequest(null);
    setReviewStatus("approved");
    setReviewNotes("");
    setUnlockPeriod(true);
  }

  async function submitReview(event) {
    event.preventDefault();

    if (!selectedRequest) {
      setError("No unlock request selected.");
      return;
    }

    if (!reviewNotes.trim()) {
      setError("Review notes are required.");
      return;
    }

    const confirmText =
      reviewStatus === "approved"
        ? unlockPeriod
          ? `Approve this request and reopen the accounting period for ${getRequestStoreCode(
              selectedRequest
            )}?`
          : `Approve this request for ${getRequestStoreCode(
              selectedRequest
            )} without reopening the accounting period?`
        : `Reject this unlock request for ${getRequestStoreCode(
            selectedRequest
          )}?`;

    const confirmed = window.confirm(confirmText);

    if (!confirmed) return;

    setReviewing(true);
    setMessage("");
    setError("");

    try {
      const response = await axiosClient.patch(
        `/audit-unlock-requests/${selectedRequest.id}/review`,
        {
          status: reviewStatus,
          review_notes: reviewNotes,
          unlock_period: unlockPeriod,
        }
      );

      setMessage(response.data.message || "Unlock request reviewed.");
      closeReviewModal();
      await loadUnlockRequests();
    } catch (error) {
      setError(getFriendlyApiError(error, "Failed to review unlock request."));
    } finally {
      setReviewing(false);
    }
  }

  function exportRequestsCsv() {
    if (displayedRequests.length === 0) {
      setError("No unlock requests available to export.");
      return;
    }

    const rows = [
      [
        "ID",
        "Store Code",
        "Store Name",
        "Status",
        "Period",
        "Period Start",
        "Period End",
        "Area",
        "Requested Action",
        "Reason",
        "Requested By",
        "Requested At",
        "Reviewed By",
        "Reviewed At",
        "Review Notes",
      ],
      ...displayedRequests.map((request) => [
        request.id,
        getRequestStoreCode(request),
        getRequestStoreName(request),
        formatStatus(request.status),
        request.period_label || "",
        request.period_start || "",
        request.period_end || "",
        formatArea(request.request_area),
        request.requested_action || "",
        request.reason || "",
        request.requested_by_name || request.requested_by_username || "",
        request.created_at || "",
        request.reviewed_by_name || request.reviewed_by_username || "",
        request.reviewed_at || "",
        request.review_notes || "",
      ]),
    ];

    const csv = rows
      .map((row) =>
        row
          .map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`)
          .join(",")
      )
      .join("\n");

    const blob = new Blob([`\uFEFF${csv}`], {
      type: "text/csv;charset=utf-8;",
    });

    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `chalin03-${makeSafeFileName(
      currentStoreCode
    )}-audit-unlock-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();

    window.URL.revokeObjectURL(url);
    setMessage("Audit unlock requests CSV downloaded successfully.");
  }

  if (!canReview) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1>Access Denied</h1>
            <p>
              You are not allowed to open Audit Unlock Requests for{" "}
              {currentStoreCode} — {currentStoreName}.
            </p>
          </div>
        </div>

        <div className="error-box">
          Only admin and manager accounts can review audit unlock requests.
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Audit Unlock Requests</h1>
          <p>
            Review requests to reopen approved accounting periods for correction
            in{" "}
            <strong>
              {currentStoreCode} — {currentStoreName}
            </strong>
          </p>
        </div>

        <div
          style={{
            display: "flex",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <button type="button" onClick={() => window.dispatchEvent(new Event("open-approval-centre"))}>
            Open Approval Centre
          </button>
          <button type="button" onClick={() => loadUnlockRequests()} disabled={loading}>
            {loading ? "Loading..." : "Refresh"}
          </button>

          <button
            type="button"
            className="secondary-button"
            onClick={exportRequestsCsv}
          >
            Export CSV
          </button>
        </div>
      </div>

      <div
        style={{
          marginBottom: "18px",
          padding: "14px",
          borderRadius: "14px",
          background: "#eff6ff",
          border: "1px solid #bfdbfe",
          color: "#1e3a8a",
          fontWeight: "800",
        }}
      >
        Current selected store: {currentStoreCode} — {currentStoreName}
        {currentStoreLocation ? ` - ${currentStoreLocation}` : ""}
        <br />
        <small>
          Unlock requests, review decisions, CSV exports and reopened periods
          are filtered to this selected store only. Review coverage now includes
          sales, debts, purchases, returns, stock transfers, stock adjustments,
          stock ledger source records, SMS, backups, restore actions and
          maintenance clear-data events.
        </small>
      </div>

      <CustomerCreditApprovalPanel branchId={branchId} userId={user?.id} />

      <div className="warning-box">
        <strong>Review rule:</strong> Approving an unlock request should explain
        exactly what must be corrected. For stock ledger issues, correct the
        source record: sale, purchase, return, stock adjustment or stock transfer.
        For SMS issues, check the SMS log and provider response before retrying.
      </div>

      {message && <div className="success-box">{message}</div>}
      {error && <div className="error-box">{error}</div>}

      <div className="cards-grid">
        <div className="stat-card">
          <span>{currentStoreCode} Total Requests</span>
          <strong>{summary.total_requests || localSummary.total || 0}</strong>
        </div>

        <div className="stat-card">
          <span>Pending</span>
          <strong>{summary.pending_count || localSummary.pending || 0}</strong>
        </div>

        <div className="stat-card">
          <span>Approved</span>
          <strong>{summary.approved_count || localSummary.approved || 0}</strong>
        </div>

        <div className="stat-card">
          <span>Rejected</span>
          <strong>{summary.rejected_count || localSummary.rejected || 0}</strong>
        </div>

        <div className="stat-card">
          <span>Stock / Ledger Related</span>
          <strong>{localSummary.stockRelated}</strong>
        </div>

        <div className="stat-card">
          <span>SMS Related</span>
          <strong>{localSummary.smsRelated}</strong>
        </div>

        <div className="stat-card">
          <span>System / Audit Related</span>
          <strong>{localSummary.systemRelated}</strong>
        </div>
      </div>

      {pendingRequests.length > 0 && (
        <div
          className="warning-box"
          style={{
            marginBottom: "18px",
          }}
        >
          <strong>{pendingRequests.length}</strong> unlock request
          {pendingRequests.length === 1 ? "" : "s"} waiting for review in{" "}
          <strong>{currentStoreCode}</strong>.
        </div>
      )}

      <div className="section-card">
        <h2>Filter Requests - {currentStoreCode}</h2>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
            gap: "12px",
            alignItems: "end",
          }}
        >
          <div>
            <label>Status</label>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">All statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>

          <div>
            <label>Area</label>
            <select
              value={areaFilter}
              onChange={(event) => setAreaFilter(event.target.value)}
            >
              {REQUEST_AREA_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label>Search</label>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search period, reason, staff, store, SMS, stock transfer or area"
            />
          </div>

          <button type="button" onClick={() => loadUnlockRequests()}>
            Apply
          </button>

          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              setStatusFilter("");
              setAreaFilter("");
              setSearch("");
              loadUnlockRequests({
                status: "",
                search: "",
              });
            }}
          >
            Clear
          </button>
        </div>
      </div>

      <div className="section-card">
        <h2>Unlock Request Records - {currentStoreCode}</h2>

        {loading ? (
          <p>Loading unlock requests for {currentStoreCode}...</p>
        ) : displayedRequests.length === 0 ? (
          <p>No unlock requests found for {currentStoreCode}.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Status</th>
                <th>Store</th>
                <th>Period</th>
                <th>Area</th>
                <th>Requested By</th>
                <th>Reason</th>
                <th>Reviewed By</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>

            <tbody>
              {displayedRequests.map((request) => (
                <tr key={request.id}>
                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "6px 10px",
                        borderRadius: "999px",
                        fontWeight: "900",
                        fontSize: "12px",
                        ...getStatusStyle(request.status),
                      }}
                    >
                      {formatStatus(request.status)}
                    </span>
                  </td>

                  <td>
                    <strong>{getRequestStoreCode(request)}</strong>
                    <br />
                    <small>{getRequestStoreName(request)}</small>
                  </td>

                  <td>
                    <strong>{request.period_label || "-"}</strong>
                    <br />
                    <small>
                      {request.period_start || "-"} to{" "}
                      {request.period_end || "-"}
                    </small>
                  </td>

                  <td>
                    <span
                      style={{
                        display: "inline-block",
                        padding: "6px 10px",
                        borderRadius: "999px",
                        fontWeight: "900",
                        fontSize: "12px",
                        ...getAreaStyle(request.request_area),
                      }}
                    >
                      {formatArea(request.request_area)}
                    </span>
                    <br />
                    <small>{request.requested_action || "-"}</small>
                  </td>

                  <td>
                    {request.requested_by_name ||
                      request.requested_by_username ||
                      "-"}
                  </td>

                  <td
                    style={{
                      maxWidth: "300px",
                      whiteSpace: "normal",
                    }}
                  >
                    {request.reason || "-"}
                    <br />
                    <small style={{ color: "#64748b" }}>
                      {getAreaReviewGuide(request.request_area)}
                    </small>
                  </td>

                  <td>
                    {request.reviewed_by_name ||
                      request.reviewed_by_username ||
                      "-"}
                    <br />
                    <small>{formatDateTime(request.reviewed_at)}</small>
                  </td>

                  <td>{formatDateTime(request.created_at)}</td>

                  <td>
                    {String(request.status || "").toLowerCase() ===
                    "pending" ? (role==="manager"&&(!Number(request.requested_by)||Number(request.requested_by)===Number(user?.id))?<small>Awaiting independent reviewer</small>:
                      <div
                        style={{
                          display: "flex",
                          gap: "8px",
                          flexWrap: "wrap",
                        }}
                      >
                        <button
                          type="button"
                          onClick={() => openReviewModal(request, "approved")}
                        >
                          Approve
                        </button>

                        <button
                          type="button"
                          className="small-danger"
                          onClick={() => openReviewModal(request, "rejected")}
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <small>{request.review_notes || "Reviewed"}</small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedRequest && (
        <div className="modal-backdrop">
          <div className="receipt-modal">
            <div className="modal-header">
              <div>
                <h2>
                  {reviewStatus === "approved"
                    ? "Approve Unlock Request"
                    : "Reject Unlock Request"}
                </h2>
                <p>
                  Store:{" "}
                  <strong>
                    {getRequestStoreCode(selectedRequest)} —{" "}
                    {getRequestStoreName(selectedRequest)}
                  </strong>
                  <br />
                  Period: <strong>{selectedRequest.period_label}</strong>
                </p>
              </div>

              <button
                type="button"
                className="secondary-button"
                onClick={closeReviewModal}
              >
                Close
              </button>
            </div>

            <form className="receipt-preview" onSubmit={submitReview}>
              <div className="receipt-info-grid">
                <p>
                  <strong>Store:</strong>{" "}
                  {getRequestStoreCode(selectedRequest)} —{" "}
                  {getRequestStoreName(selectedRequest)}
                </p>

                <p>
                  <strong>Requested By:</strong>{" "}
                  {selectedRequest.requested_by_name ||
                    selectedRequest.requested_by_username ||
                    "-"}
                </p>

                <p>
                  <strong>Area:</strong>{" "}
                  {formatArea(selectedRequest.request_area)}
                </p>

                <p>
                  <strong>Action:</strong>{" "}
                  {selectedRequest.requested_action || "-"}
                </p>

                <p>
                  <strong>Period Start:</strong>{" "}
                  {formatDate(selectedRequest.period_start)}
                </p>

                <p>
                  <strong>Period End:</strong>{" "}
                  {formatDate(selectedRequest.period_end)}
                </p>

                <p>
                  <strong>Requested At:</strong>{" "}
                  {formatDateTime(selectedRequest.created_at)}
                </p>
              </div>

              <div
                style={{
                  marginTop: "14px",
                  padding: "14px",
                  borderRadius: "12px",
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                }}
              >
                <strong>Request Reason:</strong>
                <p
                  style={{
                    marginBottom: 0,
                    lineHeight: 1.6,
                  }}
                >
                  {selectedRequest.reason}
                </p>
              </div>

              <div className="warning-box">
                <strong>Review guide:</strong>{" "}
                {getAreaReviewGuide(selectedRequest.request_area)}
              </div>

              <label>Review Decision</label>
              <select
                value={reviewStatus}
                onChange={(event) => {
                  const nextStatus = event.target.value;
                  setReviewStatus(nextStatus);
                  setUnlockPeriod(nextStatus === "approved");
                }}
              >
                <option value="approved">Approve Request</option>
                <option value="rejected">Reject Request</option>
              </select>

              {reviewStatus === "approved" && (
                <label
                  style={{
                    display: "flex",
                    gap: "10px",
                    alignItems: "center",
                    marginTop: "12px",
                    fontWeight: "800",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={unlockPeriod}
                    onChange={(event) => setUnlockPeriod(event.target.checked)}
                    style={{
                      width: "18px",
                      height: "18px",
                    }}
                  />
                  Reopen this accounting period for correction in{" "}
                  {getRequestStoreCode(selectedRequest)}
                </label>
              )}

              <label>Review Notes</label>
              <textarea
                value={reviewNotes}
                onChange={(event) => setReviewNotes(event.target.value)}
                placeholder={
                  reviewStatus === "approved"
                    ? `Approved. Correction area: ${formatArea(
                        selectedRequest.request_area
                      )}. Explain the exact record to correct and what the accountant/manager must recheck.`
                    : `Rejected. Correction area: ${formatArea(
                        selectedRequest.request_area
                      )}. Explain why the request is not enough or what evidence is missing.`
                }
                rows={5}
              />

              <div className="modal-actions">
                <button type="submit" disabled={reviewing}>
                  {reviewing
                    ? "Saving..."
                    : reviewStatus === "approved"
                    ? "Approve Request"
                    : "Reject Request"}
                </button>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={closeReviewModal}
                  disabled={reviewing}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
