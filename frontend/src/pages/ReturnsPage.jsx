import { useEffect, useMemo, useRef, useState } from "react";
import axiosClient from "../api/axiosClient";
import { useAuth } from "../context/AuthContext";
import MultiItemReturnPanel from "../components/MultiItemReturnPanel";
import "./ReturnsPage.css";

const EMPTY_FORM = {
  product_id: "",
  quantity: "",
  reason: "",
  return_type: "",
  refund_amount: "",
  refund_method: "none",
  refund_reference: "",
};

export default function ReturnsPage() {
  const { user, branchId, branchCode, branchName, branchLocation } = useAuth();
  const role = String(user?.role || "").toLowerCase();
  const requestOnly = !["admin","manager"].includes(role);
  const canReadHistory = ["admin","manager","auditor"].includes(role);
  const defaultForm = () => ({...EMPTY_FORM});

  const currentStoreCode =
    branchCode || user?.branch_code || user?.selected_branch?.branch_code ||
    user?.selected_branch?.code || "STORE";
  const currentStoreName =
    branchName || user?.branch_name || user?.selected_branch?.branch_name ||
    user?.selected_branch?.name || "Selected Store";
  const currentStoreLocation =
    branchLocation || user?.branch_location ||
    user?.selected_branch?.branch_location || user?.selected_branch?.location || "";

  const [sales, setSales] = useState([]);
  const [selectedSaleId, setSelectedSaleId] = useState("");
  const saleItemsRequest = useRef(0);
  const [selectedSale, setSelectedSale] = useState(null);
  const [saleItems, setSaleItems] = useState([]);
  const [returnsList, setReturnsList] = useState([]);
  const [summary, setSummary] = useState({
    return_count: 0,
    total_quantity_returned: 0,
    total_refunded: 0,
  });
  const [saleSearch, setSaleSearch] = useState("");
  const [returnSearch, setReturnSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [form, setForm] = useState(defaultForm);
  const [saving, setSaving] = useState(false);
  const [refundQuote, setRefundQuote] = useState(null);
  const [refundQuoteError, setRefundQuoteError] = useState("");
  const [refundQuoteLoading, setRefundQuoteLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const selectedReturnItem = useMemo(
    () => saleItems.find((item) => Number(item.product_id) === Number(form.product_id)),
    [saleItems, form.product_id]
  );
  const quoteMatches = Boolean(
    refundQuote &&
    Number(refundQuote.product_id) === Number(form.product_id) &&
    Number(refundQuote.quantity) === Number(form.quantity)
  );
  const estimatedReturnAmount = quoteMatches
    ? Number(refundQuote.maximum_refund || 0)
    : 0;
  const historicalGrossEstimate =
    Number(selectedReturnItem?.unit_price || 0) * Number(form.quantity || 0);

  useEffect(() => {
    let cancelled = false;
    setRefundQuote(null);
    setRefundQuoteError("");
    setRefundQuoteLoading(false);

    if (form.return_type !== "refund" || !selectedSaleId || !selectedReturnItem ||
        !Number.isInteger(Number(form.quantity)) || Number(form.quantity) <= 0) {
      return undefined;
    }

    if (Number(form.quantity) > Number(selectedReturnItem.remaining_quantity || 0)) {
      setRefundQuoteError("Quantity exceeds the units available for return.");
      return undefined;
    }

    setRefundQuoteLoading(true);
    axiosClient.get(`/returns/sales/${selectedSaleId}/refund-quote`, {
      params: { product_id: Number(form.product_id), quantity: Number(form.quantity) },
    }).then((response) => {
      if (!cancelled) setRefundQuote(response.data);
    }).catch((requestError) => {
      if (!cancelled) setRefundQuoteError(
        requestError?.response?.data?.message ||
        "Could not verify the historical refund limit."
      );
    }).finally(() => {
      if (!cancelled) setRefundQuoteLoading(false);
    });

    return () => { cancelled = true; };
  }, [
    selectedSaleId, form.product_id, form.quantity, form.return_type,
    selectedReturnItem, branchId,
  ]);

  function formatMoney(value) {
    return `GHS ${Number(value || 0).toFixed(2)}`;
  }

  function getRecordStoreCode(record) {
    return record?.branch_code || record?.store_code || currentStoreCode;
  }

  function getRecordStoreName(record) {
    return record?.branch_name || record?.store_name || currentStoreName;
  }

  function apiMessage(requestError, fallback) {
    return requestError?.response?.data?.message || fallback;
  }

  async function loadSales() {
    const response = await axiosClient.get("/returns/sales", {
      params: { search: saleSearch },
    });
    setSales(response.data.sales || []);
  }

  async function loadReturns() {
    if (!canReadHistory) return;
    const response = await axiosClient.get("/returns", {
      params: { search: returnSearch, from, to },
    });
    setReturnsList(response.data.returns || []);
    setSummary(response.data.summary || {});
  }

  async function loadPageData() {
    setError("");
    try {
      await Promise.all([loadSales(), loadReturns()]);
    } catch (requestError) {
      setError(
        apiMessage(
          requestError,
          "Failed to load returns."
        )
      );
    }
  }

  async function loadSaleItems(saleId) {
    const requestId = ++saleItemsRequest.current;
    setError("");
    if (!saleId) {
      setSelectedSale(null);
      setSaleItems([]);
      return;
    }

    try {
      const response = await axiosClient.get(`/returns/sales/${saleId}/items`);
      if (requestId !== saleItemsRequest.current) return;
      setSelectedSale({
        ...(response.data.sale || {}),
        branch_code:
          response.data.sale?.branch_code || response.data.sale?.store_code || currentStoreCode,
        branch_name:
          response.data.sale?.branch_name || response.data.sale?.store_name || currentStoreName,
        branch_location:
          response.data.sale?.branch_location || response.data.sale?.store_location || currentStoreLocation,
      });
      setSaleItems(response.data.items || []);
      setForm(defaultForm());
    } catch (requestError) {
      if (requestId === saleItemsRequest.current) setError(apiMessage(requestError, "Failed to load sale items."));
    }
  }

  useEffect(() => {
    // Never keep a receipt from the previously selected store on screen.
    saleItemsRequest.current += 1;
    setSelectedSaleId("");
    setSelectedSale(null);
    setSaleItems([]);
    setForm(defaultForm());
    loadPageData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  function handleSaleSelect(event) {
    const saleId = event.target.value;
    setSelectedSaleId(saleId);
    setSelectedSale(null);
    setSaleItems([]);
    setForm(defaultForm());
    loadSaleItems(saleId);
  }

  function handleFormChange(event) {
    const { name, value } = event.target;
    setForm((current) => ({
      ...current, [name]: value,
      ...(["product_id", "quantity", "return_type"].includes(name) ? { refund_amount: "" } : {}),
      ...(name === "return_type" ? { refund_method: "none", refund_reference: "" } : {}),
      ...(name === "refund_method" ? { refund_reference: "" } : {}),
    }));
  }

  async function recordReturn(event) {
    event.preventDefault();
    setMessage("");
    setError("");

    if (!selectedSaleId || !form.product_id) {
      setError("Select the sale and returned product first.");
      return;
    }
    if (!Number.isInteger(Number(form.quantity)) || Number(form.quantity) <= 0) {
      setError("Quantity must be a positive whole number.");
      return;
    }
    if (!selectedReturnItem || Number(form.quantity) > Number(selectedReturnItem.remaining_quantity || 0) ||
        Number(selectedReturnItem.active_refund_request_count || 0) > 0) {
      setError("Choose an available product and quantity with no active return request.");
      return;
    }
    if (!["stock_only", "refund"].includes(form.return_type)) {
      setError("Choose what happened when the customer returned the goods.");
      return;
    }
    if (!form.reason.trim()) {
      setError("Enter the reason for the return.");
      return;
    }

    const isRefund = form.return_type === "refund";
    if (isRefund) {
      const refundAmount = Number(form.refund_amount || 0);
      if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
        setError("Enter the actual amount of money being returned to the customer.");
        return;
      }
      if (!quoteMatches) {
        setError(refundQuoteError || "Refund limit is not yet verified. Check the selected quantity.");
        return;
      }
      if (refundAmount - estimatedReturnAmount > 0.009) {
        setError(`Refund cannot exceed ${formatMoney(estimatedReturnAmount)}.`);
        return;
      }
      if (!["cash", "momo", "bank", "other"].includes(form.refund_method)) {
        setError("Choose the exact channel that will be used for the refund.");
        return;
      }
      if (
        ["momo", "bank", "other"].includes(form.refund_method) &&
        !form.refund_reference.trim()
      ) {
        setError("Enter the transaction or reference number for this refund.");
        return;
      }
    }

    setSaving(true);
    try {
      const payload = {
        sale_id: Number(selectedSaleId),
        product_id: Number(form.product_id),
        quantity: Number(form.quantity),
        reason: form.reason.trim(),
        return_type: isRefund ? "refund" : "stock_only",
        refund_amount: isRefund ? Number(form.refund_amount || 0) : 0,
        refund_method: isRefund ? form.refund_method : "none",
        refund_reference: isRefund ? form.refund_reference.trim() : "",
      };

      const response = isRefund || requestOnly
        ? await axiosClient.post(
            "/audit-unlock-requests/operational/return-refund",
            payload
          )
        : await axiosClient.post("/returns", payload);

      setMessage(response.data.message || "Return processed successfully.");
      setForm(defaultForm());

      if (response.data.pending_approval) {
        window.dispatchEvent(new Event("store-request-submitted"));
        await Promise.all([loadSaleItems(selectedSaleId), loadSales()]);
      } else {
        await Promise.all([
          loadSaleItems(selectedSaleId),
          loadReturns(),
          loadSales(),
        ]);
      }
    } catch (requestError) {
      setError(apiMessage(requestError, "Failed to process the return."));
    } finally {
      setSaving(false);
    }
  }

  async function handleMultiReturnResult(result) {
    setMessage(result?.message || "");
    setError(result?.error || "");

    if (result?.pendingApproval) window.dispatchEvent(new Event("store-request-submitted"));
    if (!result?.pendingApproval) {
      await Promise.all([
        loadSaleItems(selectedSaleId),
        loadReturns(),
        loadSales(),
      ]);
    } else {
      await Promise.all([loadSaleItems(selectedSaleId), loadSales()]);
    }
  }

  if (!["admin", "manager", "auditor", "cashier", "staff"].includes(role)) {
    return (
      <div>
        <div className="page-header">
          <div>
            <h1>Access Denied</h1>
            <p>
              You are not allowed to open Returns for {currentStoreCode} — {currentStoreName}.
            </p>
          </div>
        </div>
        <div className="error-box">
          This account cannot submit returns.
        </div>
      </div>
    );
  }

  return (
    <div className="returns-security-page">
      <div className="page-header">
        <div>
          <h1>Returns</h1>
          <p>
            Record returned goods for <strong>{currentStoreCode} — {currentStoreName}</strong>.
          </p>
        </div>
        <button type="button" onClick={loadPageData}>Refresh</button>
      </div>

      <div style={{
        marginBottom: 18,
        padding: 14,
        borderRadius: 14,
        background: "#eff6ff",
        border: "1px solid #bfdbfe",
        color: "#1e3a8a",
        fontWeight: 800,
      }}>
        Current selected store: {currentStoreCode} — {currentStoreName}
        {currentStoreLocation ? ` - ${currentStoreLocation}` : ""}
        <br />
        <small>
          {requestOnly ? "Stock and money change only after a manager or administrator approves your return." :
            "Your returns are recorded immediately."}
          {role === "manager" && " Returns involving money back notify the Boss, administrators and auditor."}
        </small>
      </div>

      {message && <div className="success-box">{message}</div>}
      {error && <div className="error-box">{error}</div>}

      {canReadHistory && <div className="cards-grid returns-summary-grid">
        <div className="stat-card">
          <span>{currentStoreCode} Total Return Records</span>
          <strong>{summary.return_count || 0}</strong>
        </div>
        <div className="stat-card">
          <span>{currentStoreCode} Total Quantity Returned</span>
          <strong>{summary.total_quantity_returned || 0}</strong>
        </div>
        <div className="stat-card">
          <span>{currentStoreCode} Money Returned to Customers</span>
          <strong>{formatMoney(summary.total_refunded || 0)}</strong>
        </div>
      </div>}

      <div className="two-column returns-grid">
        <div className="section-card">
          <h2>Find Sale - {currentStoreCode}</h2>
          <label>Search Receipt / Customer / Phone</label>
          <div className="inline-search">
            <input
              value={saleSearch}
              onChange={(event) => setSaleSearch(event.target.value)}
              placeholder="Receipt, customer or phone"
            />
            <button type="button" onClick={loadSales}>Search</button>
          </div>

          <label>Select Sale</label>
          <select value={selectedSaleId} onChange={handleSaleSelect}>
            <option value="">Select receipt</option>
            {sales.map((sale) => (
              <option key={sale.id} value={sale.id}>
                {getRecordStoreCode(sale)} — {sale.receipt_number} — {sale.customer_name || "Walk-in"} — {formatMoney(sale.total)}
              </option>
            ))}
          </select>

          {selectedSale && (
            <div className="selected-sale-box">
              <h3>Selected Sale</h3>
              <p><strong>Store:</strong> {getRecordStoreCode(selectedSale)} — {getRecordStoreName(selectedSale)}</p>
              <p><strong>Receipt:</strong> {selectedSale.receipt_number}</p>
              <p><strong>Customer:</strong> {selectedSale.customer_name || "Walk-in Customer"}</p>
              <p><strong>Phone:</strong> {selectedSale.customer_phone || "-"}</p>
              <p><strong>Total:</strong> {formatMoney(selectedSale.total)}</p>
              <p><strong>Date:</strong> {new Date(selectedSale.created_at).toLocaleString()}</p>
            </div>
          )}
        </div>

        <MultiItemReturnPanel
          saleId={selectedSaleId}
          saleItems={saleItems}
          storeCode={currentStoreCode}
          storeName={currentStoreName}
          onResult={handleMultiReturnResult}
          requestOnly={requestOnly}
          manager={role === "manager"}
        />

        <details className="section-card returns-single-fallback">
          <summary>Single Item Return — optional fallback</summary>
          <form className="returns-single-form" onSubmit={recordReturn}>
            <h2>Record Return - {currentStoreCode}</h2>
            <div className="warning-box">
              {requestOnly ? "Track the request in the Approval Centre after submitting." : "Saving the return updates stock and records any chosen money-back outcome."}
            </div>

            <label>Returned Product</label>
            <select name="product_id" value={form.product_id} onChange={handleFormChange}>
              <option value="">Select product from sale</option>
              {saleItems.map((item) => (
                <option
                  key={item.product_id}
                  value={item.product_id}
                  disabled={Number(item.remaining_quantity) <= 0 || Number(item.active_refund_request_count || 0) > 0}
                >
                  {item.product_name} — Sold: {item.quantity_sold} — Returned: {item.returned_quantity} — Remaining: {item.remaining_quantity}
                </option>
              ))}
            </select>

            <label>Quantity Returned</label>
            <input
              type="number"
              name="quantity"
              value={form.quantity}
              onChange={handleFormChange}
              min="1"
              max={selectedReturnItem?.remaining_quantity}
              step="1"
            />

            <label>Reason</label>
            <textarea
              name="reason"
              value={form.reason}
              onChange={handleFormChange}
              placeholder="Wrong size, damaged, customer changed mind..."
            />

            <div className="returns-control-grid">
              <label>
                What happened when the goods were returned?
                <select name="return_type" value={form.return_type} onChange={handleFormChange} required>
                  <option value="" disabled>Choose return outcome</option>
                  <option value="stock_only">Goods returned — customer took no money</option>
                  <option value="refund">Goods returned — customer took money back</option>
                </select>
              </label>

              {form.return_type === "refund" && (
                <>
                  <label>
                    Amount of Money Returned
                    <input
                      type="number"
                      name="refund_amount"
                      value={form.refund_amount}
                      onChange={handleFormChange}
                      min="0.01"
                      max={quoteMatches ? estimatedReturnAmount : undefined}
                      step="0.01"
                      required
                    />
                    {quoteMatches && estimatedReturnAmount > 0 && <button type="button" className="secondary-button returns-use-maximum" onClick={() => setForm(current => ({ ...current, refund_amount: estimatedReturnAmount.toFixed(2) }))}>Use maximum: {formatMoney(estimatedReturnAmount)}</button>}
                  </label>
                  <label>
                    How was the money returned?
                    <select name="refund_method" value={form.refund_method} onChange={handleFormChange}>
                      <option value="none">Choose payment method</option>
                      <option value="cash">Cash (customer took cash)</option>
                      <option value="momo">Mobile Money (MoMo)</option>
                      <option value="bank">Bank</option>
                      <option value="other">Other</option>
                    </select>
                  </label>
                  <label>
                    Payment Reference
                    <input
                      name="refund_reference"
                      value={form.refund_reference}
                      onChange={handleFormChange}
                      placeholder="MoMo, bank or written reference"
                    />
                  </label>
                </>
              )}
            </div>

            <div className="return-amount-box">
              <span>{form.return_type === "refund"
                ? "Maximum money back for these goods (original receipt)"
                : "Original gross value of returned goods (not money paid out)"}</span>
              <strong>{form.return_type === "refund" && !quoteMatches ? "—" : formatMoney(form.return_type === "refund" ? estimatedReturnAmount : historicalGrossEstimate)}</strong>
              {form.return_type === "refund" && refundQuoteLoading && <small>Checking original receipt and previous refunds…</small>}
              {form.return_type === "refund" && refundQuoteError && <small role="alert">{refundQuoteError}</small>}
            </div>

            {form.return_type === "stock_only" && <p className="returns-outcome-note">Stock returns to inventory; no money is deducted.</p>}
            <button type="submit" disabled={saving || !form.return_type || (form.return_type === "refund" && (refundQuoteLoading || !quoteMatches))}>
              {saving ? "Processing Return…" : requestOnly ? "Submit Return for Approval" : "Record Return"}
            </button>
          </form>
        </details>
      </div>

      {saleItems.length > 0 && (
        <div className="section-card">
          <h2>Items in Selected Sale - {currentStoreCode}</h2>
          <div className="returns-table-wrap">
            <table>
              <thead>
                <tr><th>Product</th><th>Sold</th><th>Returned</th><th>Remaining</th><th>Unit Price</th></tr>
              </thead>
              <tbody>
                {saleItems.map((item) => (
                  <tr key={item.product_id} className={Number(item.remaining_quantity) <= 0 ? "returned-row" : ""}>
                    <td><strong>{item.product_name}</strong></td>
                    <td>{item.quantity_sold}</td>
                    <td>{item.returned_quantity}</td>
                    <td>{item.remaining_quantity}</td>
                    <td>{formatMoney(item.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canReadHistory && <>
      <div className="section-card">
        <h2>Filter Return Records - {currentStoreCode}</h2>
        <div className="filter-grid">
          <div><label>Search</label><input value={returnSearch} onChange={(event) => setReturnSearch(event.target.value)} placeholder="Receipt, customer, product or reason" /></div>
          <div><label>From Date</label><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></div>
          <div><label>To Date</label><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></div>
          <div className="filter-actions">
            <button type="button" onClick={loadReturns}>Apply</button>
            <button type="button" className="secondary-button" onClick={() => {
              setReturnSearch("");
              setFrom("");
              setTo("");
              window.setTimeout(() => loadReturns(), 0);
            }}>Clear</button>
          </div>
        </div>
      </div>

      <div className="section-card">
        <h2>Executed Return Records - {currentStoreCode}</h2>
        {returnsList.length === 0 ? (
          <p>No executed returns recorded yet for {currentStoreCode}.</p>
        ) : (
          <div className="returns-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Date</th><th>Store</th><th>Receipt</th><th>Customer</th>
                  <th>Product</th><th>Quantity</th><th>Return Outcome</th><th>Money Returned</th>
                  <th>Recorded / Approved</th><th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {returnsList.map((returnItem) => (
                  <tr key={returnItem.id}>
                    <td>{new Date(returnItem.returned_at).toLocaleString()}</td>
                    <td>{getRecordStoreCode(returnItem)}</td>
                    <td>{returnItem.receipt_number || "-"}</td>
                    <td>{returnItem.customer_name || "Walk-in"}<br /><small>{returnItem.customer_phone || "-"}</small></td>
                    <td><strong>{returnItem.product_name || "-"}</strong></td>
                    <td>{returnItem.quantity}</td>
                    <td>{returnItem.return_type === "refund" ? "Goods + money back" : "Goods only — no money back"}</td>
                    <td><strong>{formatMoney(returnItem.refund_amount)}</strong><br /><small>{returnItem.return_type === "refund" ? String(returnItem.refund_method || "unknown").toUpperCase() : "No payout"} {returnItem.refund_reference ? `· ${returnItem.refund_reference}` : ""}</small></td>
                    <td>{returnItem.returned_by_name || "System"}<br /><small>Approved: {returnItem.approved_by_name || "Not required"}</small></td>
                    <td>{returnItem.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </>}
    </div>
  );
}
