import {
  useEffect,
  useMemo,
  useState,
} from "react";

import axiosClient from "../api/axiosClient";

function formatMoney(value) {
  return `GHS ${Number(value || 0).toFixed(2)}`;
}

function makeLine(item) {
  return {
    product_id: Number(item.product_id),
    product_name: item.product_name,
    remaining_quantity: Number(
      item.remaining_quantity || 0
    ),
    pending_return_quantity: Number(item.pending_return_quantity || 0),
    active_refund_request_count: Number(item.active_refund_request_count || 0),
    active_refund_request_codes: Array.isArray(item.active_refund_request_codes)
      ? item.active_refund_request_codes
      : [],
    unit_price: Number(item.unit_price || 0),
    selected: false,
    quantity: "",
    refund_amount: "",
  };
}

function initialRefundDetails() {
  return {
    refund_method: "none",
    refund_reference: "",
  };
}

export default function MultiItemReturnPanel({
  saleId,
  saleItems,
  storeCode,
  storeName,
  onResult,
  requestOnly=false,
  manager=false,
}) {
  const [lines, setLines] = useState([]);
  const [reason, setReason] = useState("");
  const [outcome, setOutcome] =
    useState("stock_only");

  const [refundDetails, setRefundDetails] =
    useState(initialRefundDetails);

  const [saving, setSaving] =
    useState(false);

  const [error, setError] =
    useState("");
  const [refundQuotes, setRefundQuotes] = useState({});
  const [quoteError, setQuoteError] = useState("");
  const [quoteLoading, setQuoteLoading] = useState(false);

  useEffect(() => {
    setLines((saleItems || []).map(makeLine));
    setReason("");
    setOutcome("stock_only");
    setRefundDetails(initialRefundDetails());
    setError("");
  }, [saleId, saleItems, requestOnly]);

  const selectedLines = useMemo(
    () =>
      lines.filter(
        (line) => line.selected
      ),
    [lines]
  );

  const quoteKey = selectedLines
    .map((line) => String(line.product_id) + ":" + String(line.quantity))
    .join("|");

  useEffect(() => {
    let cancelled = false;
    setRefundQuotes({});
    setQuoteError("");
    setQuoteLoading(false);
    if (!saleId || !quoteKey) return undefined;

    if (selectedLines.some((line) =>
      !Number.isInteger(Number(line.quantity)) ||
      Number(line.quantity) <= 0 ||
      Number(line.quantity) > line.remaining_quantity
    )) {
      setQuoteError("Enter a valid available quantity for every selected product.");
      return undefined;
    }

    setQuoteLoading(true);
    Promise.all(selectedLines.map(async (line) => {
      const response = await axiosClient.get(
        `/returns/sales/${saleId}/refund-quote`,
        { params: { product_id: line.product_id, quantity: Number(line.quantity) } }
      );
      return response.data;
    })).then((quotes) => {
      if (cancelled) return;
      const next = Object.fromEntries(quotes.map((quote) => [Number(quote.product_id), quote]));
      setRefundQuotes(next);
    }).catch((requestError) => {
      if (!cancelled) setQuoteError(
        requestError?.response?.data?.message ||
        "Unable to verify the original receipt value for all selected items."
      );
    }).finally(() => {
      if (!cancelled) setQuoteLoading(false);
    });
    return () => { cancelled = true; };
  // quoteKey tracks product/quantity changes without reloading when refund fields are edited.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saleId, outcome, quoteKey]);

  function verifiedQuote(line) {
    const quote = refundQuotes[line.product_id];
    return quote && Number(quote.quantity) === Number(line.quantity) ? quote : null;
  }

  const estimatedTotal = selectedLines.reduce((total, line) => {
    const quote = verifiedQuote(line);
    return total + Number(quote?.estimated_return_amount ?? quote?.estimated_refund_amount ?? 0);
  }, 0);

  const refundTotal =
    selectedLines.reduce(
      (total, line) =>
        total +
        Number(
          line.refund_amount || 0
        ),
      0
    );

  const allQuotesVerified = selectedLines.length > 0 && selectedLines.every(line => verifiedQuote(line));
  const availableMoney = allQuotesVerified
    ? Math.min(...selectedLines.map(line => Number(verifiedQuote(line).amount_collected_available || 0)))
    : null;

  function selectLine(productId, selected) {
    setLines((current) =>
      current.map((line) => {
        if (
          line.product_id !==
          Number(productId)
        ) {
          return line;
        }

        const quantity =
          selected && !line.quantity
            ? "1"
            : line.quantity;

        return {
          ...line,
          selected,
          quantity,
          refund_amount: "",
        };
      })
    );
  }

  function changeQuantity(
    productId,
    value
  ) {
    setLines((current) =>
      current.map((line) => {
        if (
          line.product_id !==
          Number(productId)
        ) {
          return line;
        }

        return {
          ...line,
          quantity: value,
          refund_amount: "",
        };
      })
    );
  }

  function changeRefund(
    productId,
    value
  ) {
    setLines((current) =>
      current.map((line) =>
        line.product_id ===
        Number(productId)
          ? {
              ...line,
              refund_amount: value,
            }
          : line
      )
    );
  }

  function changeOutcome(value) {
    setOutcome(value);

    setLines((current) =>
      current.map((line) => ({
        ...line,
        refund_amount: "",
      }))
    );

    setRefundDetails(initialRefundDetails());
  }

  function changeRefundDetails(event) {
    setRefundDetails((current) => ({
      ...current,
      [event.target.name]: event.target.value,
      ...(event.target.name === "refund_method" ? { refund_reference: "" } : {}),
    }));
  }

  function validate() {
    if (!saleId) {
      return "Select the customer's receipt first.";
    }

    if (!selectedLines.length) {
      return "Select at least one returned product.";
    }

    if (!["stock_only", "refund"].includes(outcome)) {
      return "Choose what happened when the customer returned the goods.";
    }

    if (!reason.trim()) {
      return "Enter the reason for this customer return.";
    }

    for (const line of selectedLines) {
      const quantity = Number(
        line.quantity || 0
      );

      if (
        !Number.isInteger(quantity) ||
        quantity <= 0
      ) {
        return `${line.product_name}: enter a positive whole-number quantity.`;
      }

      if (
        quantity >
        line.remaining_quantity
      ) {
        return `${line.product_name}: only ${line.remaining_quantity} remain available for return.`;
      }

      if (outcome === "refund") {
        const refundAmount = Number(
          line.refund_amount || 0
        );

        const quote = verifiedQuote(line);
        if (!quote) {
          return quoteError || line.product_name + ": refund amount has not been verified by the server.";
        }
        const maximum = Number(quote.maximum_refund || 0);

        if (
          !Number.isFinite(
            refundAmount
          ) ||
          refundAmount <= 0
        ) {
          return `${line.product_name}: enter the actual amount of money returned.`;
        }

        if (
          refundAmount - maximum >
          0.009
        ) {
          return `${line.product_name}: refund cannot exceed ${formatMoney(maximum)}.`;
        }
      }
    }

    if (outcome === "refund") {
      const collectedAvailable = Math.min(
        ...selectedLines.map((line) =>
          Number(verifiedQuote(line)?.amount_collected_available ?? 0)
        )
      );
      if (refundTotal - collectedAvailable > 0.009) {
        return "Total requested refunds exceed the customer money still available on this receipt (" +
          formatMoney(collectedAvailable) + ").";
      }
      if (
        ![
          "cash",
          "momo",
          "bank",
          "other",
        ].includes(
          refundDetails.refund_method
        )
      ) {
        return "Choose how the customer receives their money back.";
      }

      if (
        [
          "momo",
          "bank",
          "other",
        ].includes(
          refundDetails.refund_method
        ) &&
        !refundDetails.refund_reference.trim()
      ) {
        return "Enter the refund transaction/reference number.";
      }
    }

    return "";
  }

  async function submitReturns(event) {
    event.preventDefault();
    setError("");

    const validationError = validate();

    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);

    let completed = 0;
    let pending = 0;

    try {
      for (const line of selectedLines) {
        const payload = {
          sale_id: Number(saleId),
          product_id: line.product_id,
          quantity: Number(line.quantity),
          reason: reason.trim(),
          return_type: outcome,
          refund_amount:
            outcome === "refund"
              ? Number(line.refund_amount || 0)
              : 0,
          refund_method:
            outcome === "refund"
              ? refundDetails.refund_method
              : "none",
          refund_reference:
            outcome === "refund"
              ? refundDetails.refund_reference
              : "",
        };

        const response = await axiosClient.post(
          requestOnly || outcome === "refund" ? "/audit-unlock-requests/operational/return-refund" : "/returns",
          payload
        );
        if (response.data.pending_approval) pending += 1;

        completed += 1;
      }

      await onResult({
        message: pending
          ? `${pending} return request(s) waiting for approval; ${completed - pending} recorded. Pending requests have not changed stock or money.`
          : `${completed} return(s) recorded successfully.`,
        error: "",
        pendingApproval: pending > 0,
      });
    } catch (requestError) {
      const detail =
        requestError.response?.data
          ?.message ||
        requestError.message ||
        "Failed to record return.";

      await onResult({
        message: "",
        pendingApproval: pending > 0,
        error:
          completed > 0
            ? `${completed} item${
                completed === 1
                  ? ""
                  : "s"
              } submitted before another item failed. ${detail}`
            : detail,
      });
    } finally {
      setSaving(false);
    }
  }

  if (!saleId) {
    return (
      <section className="section-card returns-batch-panel">
        <span className="returns-batch-badge">
          Single or multiple products
        </span>

        <h2>
          Record customer return
        </h2>

        <p>
          Select the customer's receipt
          first.
        </p>
      </section>
    );
  }

  return (
    <form
      className="section-card returns-batch-panel"
      onSubmit={submitReturns}
    >
      <span className="returns-batch-badge">
        Single or multiple products
      </span>

      <h2>
        Record customer return
      </h2>

      <p className="returns-batch-intro">
        Select the returned products and quantities for{" "}
        <strong>
          {storeCode} — {storeName}
        </strong>.
        Each product is processed as a separate request. If an item fails, earlier
        successful requests are not automatically rolled back.
      </p>

      {error ? <div className="error-box">{error}</div> : null}
      {outcome === "refund" && quoteLoading && (
        <p>Checking historical receipt amounts and previous refunds…</p>
      )}
      {outcome === "refund" && quoteError && (
        <div className="error-box" role="alert">{quoteError}</div>
      )}

      <div className="returns-batch-lines">
        {lines.map((line) => {
          const unavailable =
            line.remaining_quantity <= 0 || line.active_refund_request_count > 0;
          return (
            <article
              key={line.product_id}
              className={`returns-batch-line ${
                line.selected
                  ? "is-selected"
                  : ""
              }`}
            >
              <label className="returns-batch-check">
                <input
                  type="checkbox"
                  checked={line.selected}
                  disabled={unavailable}
                  onChange={(event) =>
                    selectLine(
                      line.product_id,
                      event.target.checked
                    )
                  }
                />

                <span>
                  <strong>
                    {line.product_name}
                  </strong>

                  <small>
                    Remaining available: {line.remaining_quantity}
                    {line.pending_return_quantity > 0
                      ? ` · Pending approval: ${line.pending_return_quantity}`
                      : ""}
                    {" · "}
                    Historical gross average: {formatMoney(line.unit_price)} each
                    {line.active_refund_request_codes.length > 0
                      ? ` · ${line.active_refund_request_codes.join(", ")}`
                      : ""}
                  </small>
                </span>
              </label>

              {line.selected ? (
                <div className="returns-batch-item-fields">
                  <label>
                    Quantity
                    <input
                      type="number"
                      min="1"
                      max={
                        line.remaining_quantity
                      }
                      step="1"
                      value={line.quantity}
                      onChange={(event) =>
                        changeQuantity(
                          line.product_id,
                          event.target.value
                        )
                      }
                    />
                  </label>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <div className="returns-control-grid">
        <label>
          Reason for return
          <textarea
            value={reason}
            onChange={(event) =>
              setReason(
                event.target.value
              )
            }
            placeholder="Wrong size, damaged, customer changed mind…"
          />
        </label>

        <label>
          Was any money paid back to the customer?
          <select
            required
            value={outcome}
            onChange={(event) =>
              changeOutcome(
                event.target.value
              )
            }
          >
            <option value="stock_only">Goods returned — customer took no money</option>
            <option value="refund">Goods returned — customer took money back</option>
          </select>
        </label>
      </div>

      {outcome === "stock_only" && <p className="returns-outcome-note">Returned goods go back into stock and reduce any applicable outstanding receipt balance. No money is paid back.</p>}
      {outcome === "refund" && allQuotesVerified && selectedLines.every(line => Number(verifiedQuote(line)?.maximum_refund || 0) > 0) ? (
        <section className="returns-batch-approval">
          <h3>Money returned to customer</h3>
          <p>Enter the actual money being paid back for each returned product. The maximum is based on the original receipt and money already collected.</p>
          <div className="returns-payout-lines">
            {selectedLines.map(line => {
              const quote = verifiedQuote(line);
              return <article key={line.product_id} className="returns-batch-line">
                <strong>{line.product_name} · {line.quantity} unit(s)</strong>
                <label className="returns-payout-field">
                  Amount of money returned (GHS)
                  <input type="number" min="0.01" step="0.01" required
                    max={Number(quote.maximum_refund)}
                    value={line.refund_amount}
                    onChange={event => changeRefund(line.product_id, event.target.value)} />
                </label>
                {quote && <div className="returns-quote-actions">
                  <small>Maximum: {formatMoney(quote.maximum_refund)}</small>
                  <button type="button" className="secondary-button returns-use-maximum" disabled={Number(quote.maximum_refund) <= 0}
                    onClick={() => changeRefund(line.product_id, Number(quote.maximum_refund).toFixed(2))}>Use maximum</button>
                </div>}
              </article>;
            })}
          </div>

          <div className="returns-control-grid">
            <label>
              How was the money returned?
              <select
                name="refund_method"
                value={
                  refundDetails.refund_method
                }
                onChange={
                  changeRefundDetails
                }
              >
                <option value="none">
                  Choose payment method
                </option>
                <option value="cash">
                  Cash (customer took cash)
                </option>
                <option value="momo">
                  Mobile Money (MoMo)
                </option>
                <option value="bank">
                  Bank
                </option>
                <option value="other">
                  Other
                </option>
              </select>
            </label>

            <label>
              Payment reference
              <input
                name="refund_reference"
                value={
                  refundDetails.refund_reference
                }
                onChange={
                  changeRefundDetails
                }
                placeholder="MoMo, bank or written reference"
              />
            </label>
          </div>
        </section>
      ) : null}

      <div className="returns-batch-summary">
        <div>
          <span>Selected products</span>
          <strong>
            {selectedLines.length}
          </strong>
        </div>

        <div>
          <span>Returned goods value (original receipt)</span>
          <strong>
            {selectedLines.length && !allQuotesVerified ? "—" : formatMoney(estimatedTotal)}
          </strong>
        </div>

        <div>
          <span>Money returned</span>
          <strong>
            {!outcome ? "Choose outcome" : outcome === "refund" && selectedLines.some(line => line.refund_amount === "") ? "Enter amount" : formatMoney(outcome === "refund" ? refundTotal : 0)}
          </strong>
        </div>
      </div>

      {outcome === "refund" && allQuotesVerified && selectedLines.some(line => Number(verifiedQuote(line)?.maximum_refund || 0) <= 0) && <p className="error-box">No money is available to pay back for one or more selected items. Select goods only, or record separately the goods for which money was actually paid back.</p>}
      {outcome === "refund" && availableMoney !== null && <p className={refundTotal > availableMoney + 0.009 ? "error-box" : "returns-outcome-note"}>Money available from this receipt: {formatMoney(availableMoney)}. {refundTotal > availableMoney + 0.009 ? "Reduce the total money back before submitting." : ""}</p>}
      <p className="returns-outcome-note">
        {requestOnly ? "Submit the return for manager or administrator approval. Stock and money will change only after approval." : "The return will be recorded when you submit."}
        {manager && outcome === "refund" && " The Boss, administrators and auditor are notified of money-back returns."}
      </p>
      <button type="submit" disabled={saving || !outcome || selectedLines.length === 0 ||
        (outcome === "refund" && (quoteLoading || !allQuotesVerified || selectedLines.some(line => Number(verifiedQuote(line)?.maximum_refund || 0) <= 0) || refundTotal > availableMoney + 0.009))}>
        {saving ? "Processing Return…" : requestOnly ? "Submit Return for Approval" : "Record Return"}
      </button>
    </form>
  );
}
