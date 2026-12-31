import { useEffect, useRef, useState } from "react";

import axiosClient from "../api/axiosClient";
import useSaleDiscountPermission from "../hooks/useSaleDiscountPermission";
import { formatBusinessDate, formatBusinessDateTime } from "../utils/businessDate";
import { APPROVAL_VIEW_LABELS, closingBusinessDate, fallbackApprovalView, startApprovalRequestPolling } from "../utils/approvalRequestViews";

const USER_KEY = "chalin03_user";
const TOKEN_KEY = "chalin03_token";

function parseStoredUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) || "null");
  } catch {
    return null;
  }
}

function formatMoney(value) {
  return `GHS ${Number(value || 0).toFixed(2)}`;
}

function paymentLabel(value) {
  const labels = {
    cash: "Cash",
    momo: "MoMo",
    bank: "Bank",
    credit: "Credit",
    mixed: "Mixed",
  };
  return labels[String(value || "").toLowerCase()] || value || "-";
}

function kindLabel(value) {
  const labels = {
    stock_movement: "Stock movement",
    expense_create: "Expense",
    purchase_create: "Stock purchase",
    daily_closing: "Daily closing",
    return_refund: "Customer Return",
    sale_edit: "Completed Sale Edit",
    sale_void: "Void Completed Sale",
    product_price_change: "Product Price Change",
  };
  return labels[value] || value || "Protected Action";
}

const managerKinds = ["stock_movement", "return_refund", "sale_edit", "product_price_change", "expense_create", "purchase_create", "daily_closing"];

function StoreRequestDetails({ request }) {
  const data = request.approval_payload || {};
  if (request.approval_kind === "stock_movement") {
    return <div><strong>{data.product_name}</strong><p>{data.movement_date} · {data.movement_type?.replaceAll("_"," ")}</p><p>Quantity {data.expected_quantity} → {data.proposed_quantity}</p><p>{data.reason}</p><p>{data.reference_number} {data.notes}</p></div>;
  }
  if (request.approval_kind === "expense_create") {
    return <p><strong>Expense date</strong> · {data.expense_date}</p>;
  }
  if (request.approval_kind === "purchase_create") {
    return <div className="approval-store-details">
      <strong>Stock to receive · {data.purchase_date}</strong>
      {(data.items || []).map(item => (
        <p key={item.product_id}>{item.product_name} · {item.quantity}{item.cost_price != null && <> × {formatMoney(item.cost_price)} = {formatMoney(item.line_total)}</>}</p>
      ))}
    </div>;
  }
  if (request.approval_kind === "return_refund") {
    return <div className="approval-store-details">
      <strong>{data.return_type === "stock_only" ? "Goods returned — no money taken" : "Goods returned — customer took money back"}</strong>
      <p>Quantity: {data.quantity} · Money paid back: {formatMoney(data.refund_amount)} {data.return_type === "refund" && `· ${data.refund_method?.toUpperCase()}`}</p>
      {data.refund_reference && <p>Reference: {data.refund_reference}</p>}
    </div>;
  }
  if (request.approval_kind !== "daily_closing") return null;
  const expected = data.expected;
  const variance = Number((Number(request.approval_amount) - Number(expected?.total)).toFixed(2));
  const channelVariance = expected && ["cash", "momo", "bank", "other"].some(key => Math.abs(Number(data[key + "_counted"]) - Number(expected[key])) >= 0.01);
  return <div className="approval-store-details">
    <strong>Business date · {data.closing_date}</strong>
    {[["cash","Cash"],["momo","MoMo"],["bank","Bank"],["other","Other"]].map(([key,label]) =>
      <p key={key}>{label} · {formatMoney(data[key + "_counted"])}
        {expected && <span> counted / {formatMoney(expected[key])} expected</span>}
      </p>)}
    {expected && <strong>{variance === 0 ? (channelVariance ? "Net zero, but payment channels differ" : "Balanced") : (variance < 0 ? "Short by " : "Over by ") + formatMoney(Math.abs(variance))}</strong>}
  </div>;
}

function executionLabel(request) {
  if (request.execution_status === "expired") return "Expired";
  if (request.execution_status === "executed") return request.approval_kind === "daily_closing" ? "Approved & posted" : "Executed";
  if (request.execution_status === "executing") return "Executing";
  if (request.execution_status === "failed") return "Execution Failed";
  if (request.execution_status === "rejected") return "Rejected";
  if (request.status === "rejected") return "Rejected";
  return request.approval_kind === "product_price_change" ? "Waiting for Price Approval" : request.approval_kind === "sale_edit" ? "Waiting for manager or administrator approval" : "Waiting for independent approval";
}

function statusClass(request) {
  if (request.execution_status === "executed") return "approval-status-success";
  if (request.execution_status === "failed" || request.execution_status === "expired") return "approval-status-danger";
  if (request.execution_status === "executing") return "approval-status-info";
  if (request.status === "rejected" || request.execution_status === "rejected") {
    return "approval-status-danger";
  }
  return "approval-status-pending";
}

function emptySaleForm() {
  return {
    sale_id: "",
    customer_name: "",
    customer_phone: "",
    customer_location: "",
    payment_type: "cash",
    discount_amount: "0",
    amount_tendered: "0",
    payment_allocations: { cash: "", momo: "", bank: "", other: "" },
    edit_reason: "",
    items: [],
  };
}

function normalizeSaleItems(items) {
  return (items || []).map((item) => ({
    product_id: String(item.product_id || ""),
    product_name: item.product_name || "",
    quantity: String(item.quantity || 1),
    unit_price: String(item.unit_price ?? ""),
  }));
}

export default function OperationalApprovalLauncher() {
  const [identity, setIdentity] = useState(() => ({
    user: parseStoredUser(),
    token: localStorage.getItem(TOKEN_KEY),
    path: window.location.pathname,
  }));
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("requests");
  const [requests, setRequests] = useState([]);
  const [summary, setSummary] = useState({});
  const [requestView, setRequestView] = useState("today");
  const [viewCounts, setViewCounts] = useState({});
  const [viewPage, setViewPage] = useState(null);
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestLoadError, setRequestLoadError] = useState("");
  const requestSelection = useRef({ key: "today", page: 1 });
  const requestSequence = useRef(0);
  const requestBodyRef = useRef(null);
  const [sales, setSales] = useState([]);
  const [products, setProducts] = useState([]);
  const [saleMode, setSaleMode] = useState("edit");
  const [saleForm, setSaleForm] = useState(emptySaleForm);
  const [voidReason, setVoidReason] = useState("");
  const [selectedSale, setSelectedSale] = useState(null);
  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewDecision, setReviewDecision] = useState("approve");
  const [reviewPassword, setReviewPassword] = useState("");
  const [reviewAuthMethod,setReviewAuthMethod]=useState(null);
  const [priceReviewSession,setPriceReviewSession]=useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const user = identity.user;
  const canApplyDiscount = useSaleDiscountPermission(user?.id, user?.branch_id);
  const role = String(user?.role || "").toLowerCase();
  const workspaceCode = String(
    user?.workspace_code || user?.active_workspace?.code || "spare_parts"
  ).toLowerCase();
  const visible = Boolean(
    identity.token &&
      ["admin", "manager", "auditor", "cashier", "staff"].includes(role) &&
      workspaceCode === "spare_parts" &&
      !identity.path.startsWith("/login")
  );
  const isAdmin = role === "admin";
  const canSubmitSaleCorrections = ["admin","manager","cashier","staff"].includes(role);
  const canReviewRequest = request => {
    const own=Number(request.requested_by)===Number(user?.id);
    if (role === "manager") return own ? ["return_refund","sale_edit"].includes(request.approval_kind) : managerKinds.includes(request.approval_kind) && ["staff","cashier"].includes(request.requested_by_role);
    if (!isAdmin) return false;
    if (own && request.approval_kind !== "return_refund") return false;
    if(request.approval_kind==="product_delete")return Boolean(user?.is_original_system_administrator||Number(user?.id)===1&&user?.username==="admin");
    return [...managerKinds, "sale_void"].includes(request.approval_kind);
  };
  const useSessionReview=reviewTarget?.approval_kind==="product_price_change"&&priceReviewSession;
  const useAuthenticator=reviewTarget?.approval_kind!=="product_delete"&&(reviewAuthMethod==="authenticator"||["authenticator","passkey"].includes(user?.login_method));

  // The launcher badge covers every authorized approval, not just the selected section.
  const pendingCount = Number(summary.pending || 0) + Number(summary.failed || 0);

  useEffect(() => {
    const syncIdentity = () => {
      setIdentity({
        user: parseStoredUser(),
        token: localStorage.getItem(TOKEN_KEY),
        path: window.location.pathname,
      });
    };

    const interval = window.setInterval(syncIdentity, 3000);
    window.addEventListener("storage", syncIdentity);
    window.addEventListener("popstate", syncIdentity);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("storage", syncIdentity);
      window.removeEventListener("popstate", syncIdentity);
    };
  }, []);


  async function loadRequests(silent = false) {
    if (!visible) return;
    const selection = requestSelection.current;
    const sequence = ++requestSequence.current;
    if (!silent) setRequestLoading(true);

    try {
      const response = await axiosClient.get(
        "/audit-unlock-requests/operational",
        { params: { view: selection.key, page: selection.page }, __skipChalinReadCache: true }
      );
      if (sequence !== requestSequence.current) return;
      const data = response.data.request_view?.key === selection.key
        ? response.data : fallbackApprovalView(response.data, selection.key, selection.page);
      setRequests(data.requests || []);
      setSummary(data.summary || {});
      setViewCounts(data.request_views || {});
      setViewPage(data.request_view);
      requestSelection.current = { key: selection.key, page: data.request_view?.page || 1 };
      setReviewAuthMethod(response.data.review_auth_method || null);
      setPriceReviewSession(response.data.price_review_session === true);
      setRequestLoadError("");
    } catch (requestError) {
      if (sequence !== requestSequence.current) return;
      setRequestLoadError(requestError.response?.data?.message || "Failed to load protected approval requests.");
    } finally {
      if (sequence === requestSequence.current) setRequestLoading(false);
    }
  }

  async function selectApprovalView(key, page = 1) {
    if (!Object.hasOwn(APPROVAL_VIEW_LABELS, key)) key = "today";
    requestSelection.current = { key, page };
    setRequestView(key);
    setViewPage(null);
    setRequests([]);
    setRequestLoadError("");
    if (requestBodyRef.current) requestBodyRef.current.scrollTop = 0;
    await loadRequests();
  }

  async function loadSales() {
    setLoading(true);
    setError("");
    try {
      const [salesResponse, productsResponse] = await Promise.all([
        axiosClient.get("/sales", {
          params: { search: "", product_search: "", from: "", to: "" },
        }),
        axiosClient.get("/products"),
      ]);
      setSales(
        (salesResponse.data.sales || []).filter(
          (sale) =>
            Number(sale.is_voided || 0) !== 1 &&
            !["voided", "cancelled"].includes(
              String(sale.sale_status || "").toLowerCase()
            )
        )
      );
      setProducts(productsResponse.data.products || []);
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          "Failed to load sales for a correction request."
      );
    } finally {
      setLoading(false);
    }
  }

  function showCentre(nextTab = "requests", view = "today") {
    setOpen(true);
    setTab(nextTab);
    setMessage("");
    setError("");
    selectApprovalView(view);
    if (nextTab === "new" && canSubmitSaleCorrections) loadSales();
  }

  function closeCentre() {
    if (saving) return;
    setOpen(false);
    setReviewTarget(null);
    setReviewPassword("");
    setReviewNote("");
  }

  useEffect(() => {
    if (!visible) return undefined;

    // Never carry an old branch/account's review list into a newly selected scope.
    setOpen(false);
    setRequests([]);
    setViewPage(null);
    setViewCounts({});
    setSummary({});
    setReviewTarget(null);
    setReviewPassword("");
    setRequestLoadError("");
    setRequestLoading(true);
    loadRequests(true);
    const refresh = () => loadRequests(true);
    const stopPolling = startApprovalRequestPolling(refresh);
    const openRequests = event => showCentre("requests", event.detail?.view || "today");
    window.addEventListener("open-approval-centre", openRequests);
    window.addEventListener("store-request-submitted", refresh);
    return () => {
      requestSequence.current += 1;
      window.removeEventListener("open-approval-centre", openRequests);
      window.removeEventListener("store-request-submitted", refresh);
      stopPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, user?.branch_id, user?.id, role]);

  async function selectSale(saleIdValue) {
    const saleId = Number(saleIdValue);
    setSaleForm((current) => ({ ...current, sale_id: saleIdValue }));
    setSelectedSale(null);
    setError("");
    if (!saleId) return;

    setLoading(true);
    try {
      const response = await axiosClient.get(`/sales/${saleId}`);
      const sale = response.data.sale || {};
      if (!canApplyDiscount && Number(sale.discount_amount || 0) > 0) {
        setError("Discounted sales can only be corrected by the Boss or original System Administrator.");
        return;
      }
      setSelectedSale(sale);
      setSaleForm({
        sale_id: String(saleId),
        customer_name: sale.customer_name || "",
        customer_phone: sale.customer_phone || "",
        customer_location: sale.customer_location || "",
        payment_type: sale.payment_type || "cash",
        discount_amount: String(sale.discount_amount || 0),
        amount_tendered: String(
          sale.amount_tendered ?? sale.amount_paid ?? sale.total ?? 0
        ),
        payment_allocations: {
          cash: String(response.data.payment_allocations?.cash || ""),
          momo: String(response.data.payment_allocations?.momo || ""),
          bank: String(response.data.payment_allocations?.bank || ""),
          other: String(response.data.payment_allocations?.other || ""),
        },
        edit_reason: "",
        items: normalizeSaleItems(response.data.items),
      });
      setVoidReason("");
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          "Failed to load the selected sale."
      );
    } finally {
      setLoading(false);
    }
  }

  function updateItem(index, field, value) {
    setSaleForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item
      ),
    }));
  }

  function chooseProduct(index, productIdValue) {
    const product = products.find(
      (entry) => Number(entry.id) === Number(productIdValue)
    );
    setSaleForm((current) => ({
      ...current,
      items: current.items.map((item, itemIndex) =>
        itemIndex === index
          ? {
              ...item,
              product_id: productIdValue,
              product_name: product?.name || "",
              unit_price: product
                ? String(product.selling_price ?? item.unit_price ?? "")
                : "",
            }
          : item
      ),
    }));
  }

  function addItem() {
    setSaleForm((current) => ({
      ...current,
      items: [
        ...current.items,
        { product_id: "", product_name: "", quantity: "1", unit_price: "" },
      ],
    }));
  }

  function removeItem(index) {
    setSaleForm((current) => ({
      ...current,
      items: current.items.filter((_, itemIndex) => itemIndex !== index),
    }));
  }

  async function submitSaleRequest(event) {
    event.preventDefault();
    setMessage("");
    setError("");

    const saleId = Number(saleForm.sale_id);
    if (!saleId || !selectedSale) {
      setError("Select the completed sale first.");
      return;
    }

    if (saleMode === "void") {
      if (!voidReason.trim()) {
        setError("Enter the exact business reason for voiding this sale.");
        return;
      }

      const confirmed = window.confirm(
        `Send a request to void ${selectedSale.receipt_number}? The sale will remain unchanged until another authorized reviewer approves it.`
      );
      if (!confirmed) return;

      setSaving(true);
      try {
        const response = await axiosClient.post(
          `/audit-unlock-requests/operational/sale-void/${saleId}`,
          { reason: voidReason.trim() }
        );
        setMessage(response.data.message || "Sale-void request sent.");
        setVoidReason("");
        setTab("requests");
        await selectApprovalView("other");
      } catch (requestError) {
        setError(
          requestError.response?.data?.message ||
            "Failed to send the sale-void request."
        );
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!saleForm.edit_reason.trim()) {
      setError("Enter the exact reason for editing the completed sale.");
      return;
    }
    if (!saleForm.items.length) {
      setError("The proposed sale must contain at least one product.");
      return;
    }

    const badItem = saleForm.items.find(
      (item) =>
        !Number(item.product_id) ||
        !Number.isInteger(Number(item.quantity)) ||
        Number(item.quantity) <= 0
    );
    if (badItem) {
      setError("Every proposed item requires a product and positive whole quantity.");
      return;
    }

    const splitTotal = Object.values(saleForm.payment_allocations || {}).reduce(
      (sum, value) => sum + Math.max(Number(value || 0), 0),
      0
    );
    const paidNow = ["cash", "momo", "bank"].includes(saleForm.payment_type)
      ? Number(saleForm.amount_tendered || 0)
      : splitTotal;

    const confirmed = window.confirm(
      `Send the proposed changes to ${selectedSale.receipt_number} for manager or administrator approval? The current sale will not change yet.`
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      const response = await axiosClient.post(
        `/audit-unlock-requests/operational/sale-edit/${saleId}`,
        {
          customer_name: saleForm.customer_name,
          customer_phone: saleForm.customer_phone,
          customer_location: saleForm.customer_location,
          payment_type: saleForm.payment_type,
          discount_amount: canApplyDiscount ? Number(saleForm.discount_amount || 0) : 0,
          amount_tendered: paidNow,
          amount_paid: paidNow,
          payment_allocations: saleForm.payment_allocations,
          edit_reason: saleForm.edit_reason.trim(),
          items: saleForm.items.map((item) => ({
            product_id: Number(item.product_id),
            quantity: Number(item.quantity),
            unit_price:
              item.unit_price === "" ? undefined : Number(item.unit_price),
          })),
        }
      );
      setMessage(response.data.message || "Sale-edit request sent.");
      setSaleForm(emptySaleForm());
      setSelectedSale(null);
      setTab("requests");
      await selectApprovalView("other");
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          "Failed to send the sale-edit request."
      );
    } finally {
      setSaving(false);
    }
  }

  function openReview(request, decision) {
    setReviewTarget(request);
    setReviewDecision(decision);
    setReviewPassword("");
    setReviewNote(
      decision === "approve"
        ? "Reviewed the amount, reason, original record and proposed action. Approved."
        : ""
    );
    setMessage("");
    setError("");
  }

  async function submitReview(event) {
    event.preventDefault();
    if (!reviewTarget || (!useSessionReview && !reviewPassword)) {
      setError(useAuthenticator?"Enter your own current Authenticator code.":"Enter your own account password.");
      return;
    }
    if (!reviewNote.trim()) {
      setError(
        reviewDecision === "approve"
          ? "Enter an approval note."
          : "Enter the rejection reason."
      );
      return;
    }

    const reviewDescription = reviewTarget.approval_kind === "daily_closing"
      ? `daily closing for ${formatBusinessDate(closingBusinessDate(reviewTarget))} · ${reviewTarget.branch_code || "Store"} · ${formatMoney(reviewTarget.approval_amount)} counted (${reviewTarget.request_code})`
      : reviewTarget.request_code;
    const confirmed = window.confirm(
      reviewDecision === "approve"
        ? `Approve and execute ${reviewDescription}?`
        : `Reject ${reviewDescription} without changing any business record?`
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      const response = await axiosClient.post(
        `/audit-unlock-requests/operational/${reviewTarget.id}/${reviewDecision}`,
        {
          ...(useSessionReview?{}:useAuthenticator?{authenticator_code:reviewPassword}:{password:reviewPassword}),
          review_note: reviewNote.trim(),
        }
      );
      setMessage(response.data.message || "Request reviewed successfully.");
      setReviewTarget(null);
      setReviewPassword("");
      setReviewNote("");
      await loadRequests(true);
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          "Failed to review the protected request."
      );
      await loadRequests(true);
    } finally {
      setSaving(false);
    }
  }

  if (!visible) return null;

  return (
    <>
      <style>{`
        .approval-launcher-button {
          position: fixed;
          right: 18px;
          bottom: 18px;
          z-index: 2450;
          border: 1px solid #7c5d00 !important;
          border-radius: 999px;
          background: linear-gradient(135deg, #f3cf4f, #d9a90e) !important;
          color: #07182c !important;
          box-shadow: 0 18px 48px rgba(7, 24, 44, .30);
          padding: 12px 17px;
          font-weight: 950;
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 9px;
        }
        .approval-launcher-count {
          min-width: 24px;
          height: 24px;
          border-radius: 999px;
          background: #b91c1c;
          color: white;
          display: grid;
          place-items: center;
          font-size: 12px;
        }
        .approval-overlay {
          position: fixed;
          inset: 0;
          z-index: 4200;
          background: rgba(2, 6, 23, .74);
          backdrop-filter: blur(8px);
          padding: 20px;
          display: grid;
          place-items: center;
        }
        .approval-modal {
          width: min(1120px, 100%);
          max-height: 92dvh;
          overflow: hidden;
          background: #f8fafc;
          border-radius: 26px;
          box-shadow: 0 34px 100px rgba(0,0,0,.42);
          display: grid;
          grid-template-rows: auto auto minmax(0,1fr);
        }
        .approval-header {
          padding: 19px 21px;
          color: white;
          background: linear-gradient(135deg, #07182c, #0d2f55 62%, #111827);
          display: flex;
          justify-content: space-between;
          gap: 14px;
          align-items: flex-start;
        }
        .approval-header h2 { margin: 4px 0 0; font-size: 25px; }
        .approval-header p { margin: 7px 0 0; color: rgba(255,255,255,.74); }
        .approval-close {
          border: 1px solid rgba(255,255,255,.25);
          background: rgba(255,255,255,.10);
          color: white;
          border-radius: 13px;
          padding: 9px 12px;
          font-weight: 900;
          cursor: pointer;
        }
        .approval-tabs {
          padding: 11px 15px;
          background: white;
          border-bottom: 1px solid #dbe3ef;
          display: flex;
          gap: 9px;
          flex-wrap: wrap;
        }
        .approval-tabs button {
          border: 1px solid #dbe3ef;
          background: white;
          color: #0f2745;
          border-radius: 999px;
          padding: 9px 13px;
          font-weight: 900;
          cursor: pointer;
        }
        .approval-tabs button.active {
          background: #07182c;
          color: white;
          border-color: #07182c;
        }
        .approval-body { overflow: auto; padding: 17px; }
        .approval-alert { padding: 11px 13px; border-radius: 13px; margin-bottom: 12px; font-weight: 800; }
        .approval-success { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
        .approval-error { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
        .approval-summary-grid { display: grid; grid-template-columns: repeat(auto-fit,minmax(135px,1fr)); gap: 10px; margin-bottom: 14px; }
        .approval-summary-card { background: white; border: 1px solid #dbe3ef; border-radius: 15px; padding: 12px; }
        .approval-summary-card span { display:block; color:#64748b; font-size:12px; font-weight:800; }
        .approval-summary-card strong { display:block; margin-top:5px; font-size:20px; color:#07182c; }
        .approval-view-filters { display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:8px; margin:0 0 16px; }
        .approval-view-filter { display:flex; flex-direction:column; align-items:flex-start; justify-content:space-between; gap:5px; min-width:0; min-height:66px; background:white; color:#153452; padding:11px 12px; border:1px solid #dbe3ef; border-radius:13px; text-align:left; cursor:pointer; font:inherit; font-weight:800; font-size:13px; }
        .approval-view-filter[aria-pressed="true"] { background:#0d2f55; border-color:#0d2f55; color:white; box-shadow:0 4px 12px rgba(13,47,85,.15); }
        .approval-view-filter strong { font-size:22px; line-height:1; font-variant-numeric:tabular-nums; }
        .approval-view-filter small { font-size:11px; color:#6b4b0a; background:#fef3c7; border-radius:7px; padding:3px 6px; font-weight:750; }
        .approval-view-heading { display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; margin-bottom:12px; gap:10px; }
        .approval-view-heading h3 { margin:0; color:#07182c; font-size:19px; }
        .approval-view-heading p { margin:4px 0 0; color:#64748b; font-size:13px; }
        .approval-pagination { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:14px 0 0; }
        .approval-pagination button { min-height:42px; }
        .approval-pagination button:disabled { opacity:.45; cursor:not-allowed; }
        .approval-list { display:grid; gap:11px; }
        .approval-card { background:white; border:1px solid #dbe3ef; border-radius:17px; padding:14px; box-shadow:0 10px 24px rgba(15,23,42,.06); }
        .approval-card-top { display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
        .approval-card h3 { margin:0; color:#07182c; }
        .approval-card p { margin:7px 0 0; line-height:1.5; color:#334155; overflow-wrap:anywhere; }
        .approval-meta { margin-top:9px; color:#64748b; font-size:12px; font-weight:750; }
        .approval-status { display:inline-flex; align-items:center; border-radius:999px; padding:6px 10px; font-size:11px; font-weight:950; height:max-content; }
        .approval-store-details { padding:12px 14px; margin:12px 0; background:#f0f6fb; color:#153452; border-left:3px solid #2e678c; border-radius:8px; overflow-wrap:anywhere; max-height:245px; overflow:auto; }
        .approval-store-details p { margin:6px 0; font-size:14px; color:inherit; }
        .approval-status-pending { background:#fef3c7; color:#92400e; }
        .approval-status-success { background:#dcfce7; color:#166534; }
        .approval-status-danger { background:#fee2e2; color:#991b1b; }
        .approval-status-info { background:#dbeafe; color:#1d4ed8; }
        .approval-actions { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
        .approval-actions button, .approval-primary, .approval-secondary, .approval-danger {
          border-radius:12px; padding:9px 12px; font-weight:900; cursor:pointer;
        }
        .approval-primary { border:1px solid #07182c; background:#07182c; color:white; }
        .approval-secondary { border:1px solid #cbd5e1; background:white; color:#07182c; }
        .approval-danger { border:1px solid #b91c1c; background:#b91c1c; color:white; }
        .approval-form-card { background:white; border:1px solid #dbe3ef; border-radius:18px; padding:15px; }
        .approval-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; }
        .approval-form-card label { display:block; font-weight:850; color:#0f2745; }
        .approval-form-card input, .approval-form-card select, .approval-form-card textarea {
          width:100%; margin-top:5px; border:1px solid #cbd5e1; border-radius:11px; padding:10px; font:inherit; background:white;
        }
        .approval-items { display:grid; gap:10px; margin-top:14px; }
        .approval-item { display:grid; grid-template-columns:minmax(180px,1fr) 100px 135px auto; gap:9px; align-items:end; padding:10px; border:1px solid #e2e8f0; border-radius:13px; background:#f8fafc; }
        .approval-review-overlay { position:fixed; inset:0; z-index:4300; display:grid; place-items:center; background:rgba(2,6,23,.68); padding:18px; }
        .approval-review-modal { width:min(620px,100%); max-height:90dvh; overflow:auto; background:white; border-radius:22px; padding:18px; box-shadow:0 30px 90px rgba(0,0,0,.4); }
        @media (max-width: 720px) {
          .approval-launcher-button { right:10px; bottom:calc(10px + env(safe-area-inset-bottom,0px)); padding:0; width:48px; height:48px; justify-content:center; font-size:0; }
          .approval-launcher-button .approval-launcher-label{display:none;}
          .approval-launcher-button .approval-launcher-icon{font-size:21px;}
          .approval-launcher-button .approval-launcher-count{position:absolute;top:-5px;right:-5px;min-width:19px;height:19px;font-size:10px;}
          .approval-overlay { padding:0; align-items:end; }
          .approval-modal { max-height:96dvh; border-radius:22px 22px 0 0; }
          .approval-header { padding:15px; }
          .approval-body { padding:11px; }
          .approval-view-filters { grid-template-columns:repeat(2,minmax(0,1fr)); }
          .approval-view-filter:last-child { grid-column:1 / -1; min-height:56px; flex-direction:row; align-items:center; flex-wrap:wrap; }
          .approval-view-heading h3 { font-size:17px; }
          .approval-item { grid-template-columns:1fr; }
          .approval-actions { display:grid; grid-template-columns:1fr; }
          .approval-actions button { width:100%; }
        }
      `}</style>

      <button
        type="button"
        className="approval-launcher-button"
        onClick={() => showCentre("requests")}
        aria-label="Open Approval Centre" title="Open protected pricing and financial approvals"
      >
        <span className="approval-launcher-icon" aria-hidden="true">🔐</span><span className="approval-launcher-label">Approval Centre</span>
        {pendingCount > 0 ? (
          <span className="approval-launcher-count">{pendingCount}</span>
        ) : null}
      </button>

      {open ? (
        <div className="approval-overlay" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeCentre();
        }}>
          <section className="approval-modal">
            <header className="approval-header">
              <div>
                <small style={{ color: "#f3cf4f", fontWeight: 950 }}>
                  CHALIN 03 PROTECTED WORKFLOW
                </small>
                <h2>Approval Centre</h2>
                <p>
                  Managers and administrators can review staff expenses, purchases, customer returns, daily closings and price changes. Auditors can monitor decisions.
                </p>
              </div>
              <button type="button" className="approval-close" onClick={closeCentre}>
                ✕ Close
              </button>
            </header>

            <nav className="approval-tabs">
              <button
                type="button"
                className={tab === "requests" ? "active" : ""}
                onClick={() => {
                  setTab("requests");
                  loadRequests();
                }}
              >
                Requests {pendingCount ? `(${pendingCount})` : ""}
              </button>
              {canSubmitSaleCorrections && <button
                type="button"
                className={tab === "new" ? "active" : ""}
                onClick={() => {
                  setTab("new");
                  loadSales();
                }}
              >
                New Sale Edit / Void Request
              </button>}
            </nav>

            <div className="approval-body" ref={requestBodyRef}>
              {message ? <div className="approval-alert approval-success">{message}</div> : null}
              {error ? <div className="approval-alert approval-error">{error}</div> : null}

              {tab === "requests" ? (
                <>
                  <div className="approval-view-filters" role="group" aria-label="Approval request sections">
                    {Object.entries(APPROVAL_VIEW_LABELS).map(([key, label]) => (
                      <button key={key} type="button" className="approval-view-filter" aria-pressed={requestView === key}
                        onClick={() => selectApprovalView(key)}>
                        <span>{label}</span>
                        <strong>{viewCounts[key] ?? "—"}</strong>
                        {key === "other" && Number(viewCounts.other_attention || 0) > 0 &&
                          <small>{viewCounts.other_attention} need attention</small>}
                      </button>
                    ))}
                  </div>
                  <div className="approval-view-heading">
                    <div>
                      <h3>{APPROVAL_VIEW_LABELS[requestView]}</h3>
                      <p>{requestView === "today" ? `Business date: ${formatBusinessDate(viewPage?.business_date || new Date().toISOString().slice(0,10))} · Ghana` :
                        requestView === "backlog" ? "Unfinished closings for business dates other than today." :
                        requestView === "approved" ? "Successfully posted daily closings, newest business date first." :
                        requestView === "issues" ? "Failed, rejected and expired closing requests." :
                        "Returns, stock movements, expenses, purchases, sale corrections and price changes."}</p>
                    </div>
                    <button type="button" className="approval-secondary" onClick={() => loadRequests()} disabled={requestLoading}>
                      {requestLoading ? "Refreshing…" : "Refresh Requests"}
                    </button>
                  </div>
                  {requestLoadError && <div className="approval-alert approval-error" role="alert">{requestLoadError} {viewPage && "The displayed records may be out of date."}</div>}
                  {requestLoading && !viewPage ? (
                    <div className="approval-form-card" role="status">Loading approval requests…</div>
                  ) : !viewPage && requestLoadError ? null : requests.length === 0 ? (
                    <div className="approval-form-card">
                      <strong>{requestView === "today" ? "No closing requests for today's business date." : "No requests in this section."}</strong>
                      {requestView === "today" && <p>Directly posted manager closings are shown in <a href="/daily-closing">Daily Closing</a>. Earlier requests remain in their own sections.</p>}
                    </div>
                  ) : (
                    <div className="approval-list">
                      {requests.map((request) => (
                        <article className="approval-card" key={request.id}>
                          <div className="approval-card-top">
                            <div>
                              <h3>{request.approval_kind === "daily_closing" ?
                                `Daily closing · ${closingBusinessDate(request) ? formatBusinessDate(closingBusinessDate(request)) : "Date not recorded"}` :
                                `${kindLabel(request.approval_kind)} · ${request.request_code}`}</h3>
                              <div className="approval-meta">
                                {request.branch_code || "STORE"} — {request.branch_name || "Selected Store"}
                                {request.approval_kind === "daily_closing" && ` · ${request.request_code}`}
                              </div>
                              <div className="approval-meta">Submitted: {formatBusinessDateTime(request.created_at)}</div>
                            </div>
                            <span className={`approval-status ${statusClass(request)}`}>
                              {executionLabel(request)}
                            </span>
                          </div>

                          <p><strong>Requested by:</strong> {request.requested_by_name || request.requested_by_username || "-"}</p>
                          {request.approval_kind === "product_price_change" && request.approval_payload ? (
                            <div className="approval-alert" style={{background:"#fff7ed",color:"#7c2d12",border:"1px solid #fdba74",marginTop:10}}>
                              <strong>Price comparison</strong>
                              {request.approval_payload.before?.cost_price != null && <p>Cost: {formatMoney(request.approval_payload.before?.cost_price)} → {formatMoney(request.approval_payload.after?.cost_price)}</p>}
                              <p>Selling: {formatMoney(request.approval_payload.before?.selling_price)} → {formatMoney(request.approval_payload.after?.selling_price)}</p>
                              <small>Only this store's live master price will change upon approval. Old receipts are not rewritten.</small>
                            </div>
                          ) : request.approval_kind === "return_refund" ? null : <p><strong>{request.approval_kind === "daily_closing" ? "Total counted:" : "Amount / value:"}</strong> {formatMoney(request.approval_amount)}</p>}
                          <StoreRequestDetails request={request} />
                          <p><strong>Details:</strong> {request.reason || request.requested_action}</p>
                          {request.review_notes ? <p><strong>Review note:</strong> {request.review_notes}</p> : null}
                          {request.execution_error ? <p style={{ color: "#991b1b" }}><strong>Execution error:</strong> {request.execution_error}</p> : null}

                          {canReviewRequest(request) && ["pending", "failed"].includes(request.execution_status) ? (
                            <div className="approval-actions">
                              <button type="button" className="approval-primary" onClick={() => openReview(request, "approve")}>
                                {request.execution_status === "failed" ? "Review and Retry" : role === "manager" && request.approval_kind==="return_refund" && Number(request.requested_by)===Number(user?.id) ? "Confirm Return" : request.approval_kind === "return_refund" ? "Approve Return" : "Approve and Execute"}
                              </button>
                              <button type="button" className="approval-danger" onClick={() => openReview(request, "reject")}>
                                Reject
                              </button>
                            </div>
                          ) : ["manager","auditor"].includes(role)&&Number(request.requested_by)===Number(user?.id)&&["pending","failed"].includes(request.execution_status)?<p className="approval-meta">Your request · awaiting administrator review.</p>:null}
                        </article>
                      ))}
                    </div>
                  )}
                  {viewPage?.total > 0 && (
                    <div className="approval-pagination" aria-label="Approval request pages">
                      <button type="button" className="approval-secondary" disabled={requestLoading || viewPage.page === 1}
                        onClick={() => selectApprovalView(requestView, viewPage.page - 1)}>Previous</button>
                      <span className="approval-meta">Page {viewPage.page} of {viewPage.total_pages} · {viewPage.total} requests</span>
                      <button type="button" className="approval-secondary" disabled={requestLoading || viewPage.page >= viewPage.total_pages}
                        onClick={() => selectApprovalView(requestView, viewPage.page + 1)}>Next</button>
                    </div>
                  )}
                </>
              ) : (
                <form className="approval-form-card" onSubmit={submitSaleRequest}>
                  <h3 style={{ marginTop: 0 }}>Request a Completed-Sale Correction</h3>
                  <p style={{ color: "#64748b", lineHeight: 1.5 }}>
                    Edits can be approved by an authorized manager or administrator; voids require an administrator. The current
                    receipt, stock, debt and accounting records remain untouched until approval.
                  </p>

                  <div className="approval-grid">
                    <label>
                      Action
                      <select value={saleMode} onChange={(event) => setSaleMode(event.target.value)}>
                        <option value="edit">Edit completed sale</option>
                        <option value="void">Void completed sale</option>
                      </select>
                    </label>
                    <label>
                      Completed sale
                      <select value={saleForm.sale_id} onChange={(event) => selectSale(event.target.value)} required>
                        <option value="">Select receipt</option>
                        {sales.map((sale) => (
                          <option key={sale.id} value={sale.id}>
                            {sale.receipt_number} — {sale.customer_name || "Walk-in"} — {formatMoney(sale.total)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {selectedSale ? (
                    <div className="approval-alert" style={{ background: "#eff6ff", border: "1px solid #bfdbfe", color: "#1e3a8a", marginTop: 12 }}>
                      Current receipt: <strong>{selectedSale.receipt_number}</strong> · {paymentLabel(selectedSale.payment_type)} · {formatMoney(selectedSale.total)}
                    </div>
                  ) : null}

                  {saleMode === "void" ? (
                    <label style={{ marginTop: 13 }}>
                      Exact void reason
                      <textarea rows="4" value={voidReason} onChange={(event) => setVoidReason(event.target.value)} placeholder="Explain why this completed sale must be cancelled" required />
                    </label>
                  ) : (
                    <>
                      <div className="approval-grid" style={{ marginTop: 13 }}>
                        <label>Customer name<input value={saleForm.customer_name} onChange={(event) => setSaleForm((current) => ({ ...current, customer_name: event.target.value }))} /></label>
                        <label>Customer phone<input value={saleForm.customer_phone} onChange={(event) => setSaleForm((current) => ({ ...current, customer_phone: event.target.value }))} /></label>
                        <label>Payment type<select value={saleForm.payment_type} onChange={(event) => setSaleForm((current) => ({ ...current, payment_type: event.target.value }))}>{["cash","momo","bank","credit","mixed"].map((method) => <option key={method} value={method}>{paymentLabel(method)}</option>)}</select></label>
                        {canApplyDiscount && (<label>Discount (Boss / System Administrator)<input type="number" min="0" step="0.01" value={saleForm.discount_amount} onChange={(event) => setSaleForm((current) => ({ ...current, discount_amount: event.target.value }))} /></label>)}
                        {["cash","momo","bank"].includes(saleForm.payment_type) ? (
                          <label>Amount tendered<input type="number" min="0" step="0.01" value={saleForm.amount_tendered} onChange={(event) => setSaleForm((current) => ({ ...current, amount_tendered: event.target.value }))} /></label>
                        ) : null}
                        <label>Correction reason<input value={saleForm.edit_reason} onChange={(event) => setSaleForm((current) => ({ ...current, edit_reason: event.target.value }))} placeholder="Required" required /></label>
                      </div>

                      {!["cash","momo","bank"].includes(saleForm.payment_type) ? (
                        <div className="approval-grid" style={{ marginTop: 12 }}>
                          {["cash","momo","bank","other"].map((channel) => (
                            <label key={channel}>{channel.toUpperCase()} paid<input type="number" min="0" step="0.01" value={saleForm.payment_allocations[channel]} onChange={(event) => setSaleForm((current) => ({ ...current, payment_allocations: { ...current.payment_allocations, [channel]: event.target.value } }))} /></label>
                          ))}
                        </div>
                      ) : null}

                      <div className="approval-items">
                        <strong>Proposed items</strong>
                        {saleForm.items.map((item, index) => (
                          <div className="approval-item" key={`${item.product_id}-${index}`}>
                            <label>Product<select value={item.product_id} onChange={(event) => chooseProduct(index, event.target.value)} required><option value="">Select product</option>{item.product_id && !products.some((product) => Number(product.id) === Number(item.product_id)) ? <option value={item.product_id}>{item.product_name}</option> : null}{products.filter((product) => Number(product.is_active ?? 1) === 1).map((product) => <option key={product.id} value={product.id}>{product.name} — Stock {Number(product.quantity || 0)}</option>)}</select></label>
                            <label>Qty<input type="number" min="1" step="1" value={item.quantity} onChange={(event) => updateItem(index, "quantity", event.target.value)} required /></label>
                            <label>Unit price<input type="number" min="0" step="0.01" value={item.unit_price} onChange={(event) => updateItem(index, "unit_price", event.target.value)} /></label>
                            <button type="button" className="approval-danger" onClick={() => removeItem(index)} disabled={saleForm.items.length === 1}>Remove</button>
                          </div>
                        ))}
                        <button type="button" className="approval-secondary" onClick={addItem}>Add Product</button>
                      </div>
                    </>
                  )}

                  <div className="approval-actions" style={{ marginTop: 16 }}>
                    <button type="submit" className="approval-primary" disabled={saving || loading}>
                      {saving ? "Sending…" : saleMode === "void" ? "Send Void Request" : "Send Sale Edit for Approval"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </section>
        </div>
      ) : null}

      {reviewTarget ? (
        <div className="approval-review-overlay">
          <form className="approval-review-modal" onSubmit={submitReview}>
            <h2 style={{ marginTop: 0 }}>
              {reviewDecision === "approve" ? role === "manager" && reviewTarget.approval_kind==="return_refund" && Number(reviewTarget.requested_by)===Number(user?.id) ? "Confirm Return" : reviewTarget.approval_kind === "return_refund" ? "Approve Return" : "Approve and Execute" : "Reject Request"}
            </h2>
            <StoreRequestDetails request={reviewTarget} />
            <p><strong>{reviewTarget.request_code}</strong> · {kindLabel(reviewTarget.approval_kind)} · {formatMoney(reviewTarget.approval_amount)}</p>
            {reviewTarget.approval_kind === "daily_closing" && <StoreRequestDetails request={reviewTarget} />}
            <div className="approval-alert" style={{ background: "#f8fafc", border: "1px solid #e2e8f0", color: "#334155" }}>
              {reviewTarget.reason}
            </div>
            <label style={{ display: "block", fontWeight: 850 }}>
              {reviewDecision === "approve" ? "Approval note" : "Rejection reason"}
              <textarea style={{ width: "100%", marginTop: 5, padding: 10, borderRadius: 11, border: "1px solid #cbd5e1" }} rows="4" value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} required />
            </label>
            {!useSessionReview && <><label style={{ display: "block", fontWeight: 850, marginTop: 12 }}>
              {useAuthenticator?"Your Authenticator code":"Your account password"}
              <input style={{ width: "100%", marginTop: 5, padding: 10, borderRadius: 11, border: "1px solid #cbd5e1" }} type={useAuthenticator?"text":"password"} inputMode={useAuthenticator?"numeric":undefined} maxLength={useAuthenticator?6:undefined} value={reviewPassword} onChange={(event) => setReviewPassword(useAuthenticator?event.target.value.replace(/\D/g,"").slice(0,6):event.target.value)} autoComplete={useAuthenticator?"one-time-code":"current-password"} required />
            </label>
            <p style={{ color: "#64748b", fontSize: 12 }}>
              Your own verification credential is used only for this decision and is never saved in the approval request.
            </p></>}
            {useSessionReview && <p style={{color:"#475569",fontSize:13}}>This decision uses your verified sign-in session and is recorded under your account.</p>}
            {error&&<div role="alert" className="approval-alert" style={{color:"#991b1b",background:"#fef2f2"}}>{error}</div>}
            <div className="approval-actions">
              <button type="submit" className={reviewDecision === "approve" ? "approval-primary" : "approval-danger"} disabled={saving}>
                {saving ? "Processing…" : reviewDecision === "approve" ? role === "manager" && reviewTarget.approval_kind==="return_refund" && Number(reviewTarget.requested_by)===Number(user?.id) ? "Confirm Return Now" : reviewTarget.approval_kind === "return_refund" ? "Approve Return Now" : "Approve and Execute Now" : "Reject Without Changes"}
              </button>
              <button type="button" className="approval-secondary" onClick={() => setReviewTarget(null)} disabled={saving}>Cancel</button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
