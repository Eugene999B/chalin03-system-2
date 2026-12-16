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
    refund_amount: "0",
    refundManuallyEdited: false,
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
    useState(requestOnly ? "refund" : "stock_only");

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
    setOutcome(requestOnly ? "refund" : "stock_only");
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
    if (outcome !== "refund" || !saleId || !quoteKey) return undefined;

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
      setLines((current) => current.map((line) => {
        const quote = next[line.product_id];
        if (!quote || !line.selected || line.refundManuallyEdited ||
            Number(quote.quantity) !== Number(line.quantity)) return line;
        return { ...line, refund_amount: Number(quote.maximum_refund).toFixed(2) };
      }));
    }).catch((requestError) => {
      if (!cancelled) setQuoteError(
        requestError?.response?.data?.message ||
        "Unable to verify the refund limits for all selected items."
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

  const estimatedTotal =
    outcome === "refund"
      ? selectedLines.reduce((total, line) =>
          total + Number(verifiedQuote(line)?.estimated_refund_amount || 0), 0)
      : selectedLines.reduce(
      (total, line) =>
        total +
        line.unit_price *
          Number(line.quantity || 0),
      0
    );

  const refundTotal =
    selectedLines.reduce(
      (total, line) =>
        total +
        Number(
          line.refund_amount || 0
        ),
      0
    );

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
          refund_amount: "0",
          refundManuallyEdited: false,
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
          refund_amount: "0",
          refundManuallyEdited: false,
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
              refundManuallyEdited: true,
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
        refund_amount: "0",
        refundManuallyEdited: false,
      }))
    );

    if (value === "stock_only") {
      setRefundDetails(initialRefundDetails());
    }
  }

  function changeRefundDetails(event) {
    setRefundDetails((current) => ({
      ...current,
      [event.target.name]:
        event.target.value,
    }));
  }

  function validate() {
    if (requestOnly && outcome !== "refund") return "Submit a refund request for manager or administrator review.";
    if (!saleId) {
      return "Select the customer's receipt first.";
    }

    if (!selectedLines.length) {
      return "Select at least one returned product.";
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
          return `${line.product_name}: enter the amount refunded.`;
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
        return "Choose the refund channel.";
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

        if (outcome === "refund") {
          await axiosClient.post(
            "/audit-unlock-requests/operational/return-refund",
            payload
          );
        } else {
          await axiosClient.post(
            "/returns",
            payload
          );
        }

        completed += 1;
      }

      await onResult({
        message:
          outcome === "refund"
            ? requestOnly
              ? `${completed} refund request${completed === 1 ? "" : "s"} sent for approval. Stock and money remain unchanged until approval.`
              : `${completed} refund${completed === 1 ? "" : "s"} approved and recorded. Stock has been updated.`
            : `${completed} returned product${completed === 1 ? "" : "s"} recorded successfully.`,
        error: "",
        pendingApproval: outcome === "refund" && requestOnly,
      });
    } catch (requestError) {
      const detail =
        requestError.response?.data
          ?.message ||
        requestError.message ||
        "Failed to record return.";

      await onResult({
        message: "",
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
          Multi-item return
        </span>

        <h2>
          Return Several Products Together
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
        Multi-item return
      </span>

      <h2>
        Return Several Products Together
      </h2>

      <p className="returns-batch-intro">
        Select every returned product and quantity for{" "}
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
          const quote = verifiedQuote(line);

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

                  {outcome === "refund" ? (
                    <label>
                      Refund amount
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        max={quote ? Number(quote.maximum_refund) : undefined}
                        value={
                          line.refund_amount
                        }
                        onChange={(event) =>
                          changeRefund(
                            line.product_id,
                            event.target
                              .value
                          )
                        }
                      />
                      {quote && (
                        <small>Server-verified limit: {formatMoney(quote.maximum_refund)}</small>
                      )}
                    </label>
                  ) : null}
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
          Return outcome
          <select
            value={outcome}
            onChange={(event) =>
              changeOutcome(
                event.target.value
              )
            }
          >
            {!requestOnly && <option value="stock_only">
              Stock only — no money returned
            </option>}

            <option value="refund">
              {requestOnly ? "Financial refund — send for review" : "Financial refund — record now"}
            </option>
          </select>
        </label>
      </div>

      {outcome === "refund" ? (
        <section className="returns-batch-approval">
          <h3>
            {requestOnly ? "Manager or administrator approval" : "Automatic approval"}
          </h3>
          <p>
            {requestOnly ? "Track this request in the Approval Centre. Stock and money change only after approval." : "Check each amount before submitting. Your refunds are recorded immediately."}
            {manager && " The Boss, administrators and auditor are notified."}
          </p>

          <div className="returns-control-grid">
            <label>
              Refund channel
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
                  Select channel
                </option>
                <option value="cash">
                  Cash
                </option>
                <option value="momo">
                  Mobile Money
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
              Refund reference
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
          <span>Estimated value</span>
          <strong>
            {formatMoney(
              estimatedTotal
            )}
          </strong>
        </div>

        <div>
          <span>Total refund</span>
          <strong>
            {formatMoney(
              outcome === "refund"
                ? refundTotal
                : 0
            )}
          </strong>
        </div>
      </div>

      <button
        type="submit"
        disabled={
          saving ||
          selectedLines.length === 0 ||
          (outcome === "refund" && (quoteLoading || selectedLines.some((line) => !verifiedQuote(line))))
        }
      >
        {saving
          ? outcome === "refund"
            ? requestOnly ? "Sending Approval Requests…" : "Recording Refunds…"
            : "Saving Selected Returns…"
          : outcome === "refund"
          ? requestOnly ? `Send ${selectedLines.length || ""} Refund Request${selectedLines.length === 1 ? "" : "s"} for Approval`
            : `Record ${selectedLines.length || ""} Refund${selectedLines.length === 1 ? "" : "s"} Now`
          : `Save ${selectedLines.length || ""} Selected Return${selectedLines.length === 1 ? "" : "s"}`}
      </button>
    </form>
  );
}
