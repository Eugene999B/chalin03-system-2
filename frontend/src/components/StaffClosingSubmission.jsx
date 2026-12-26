import { useEffect, useState } from "react";
import axiosClient from "../api/axiosClient";
import "./StaffClosingSubmission.css";

const channels = [
  ["cash_counted", "Cash"], ["momo_counted", "Mobile Money"],
  ["bank_counted", "Bank"], ["other_counted", "Other"],
];
const emptyCount = Object.fromEntries(channels.map(([field]) => [field, ""]));
const money = value => "GHS " + Number(value).toLocaleString("en-GH", {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});

export default function StaffClosingSubmission({ store }) {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);

  return (
    <section className="dc-page staff-closing">
      <header>
        <div><span>{store}</span><h1>Daily Closing</h1></div>
        <label>Business date
          <input type="date" value={date} disabled={busy} max={today}
            onChange={event => setDate(event.target.value)} />
        </label>
      </header>
      {date && date <= today
        ? <ClosingCount key={date} date={date} busy={busy} setBusy={setBusy} />
        : <p role="alert">Choose today or an earlier business date.</p>}
    </section>
  );
}

function ClosingCount({ date, busy, setBusy }) {
  const [count, setCount] = useState(emptyCount);
  const [notes, setNotes] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submission, setSubmission] = useState(null);
  const [error, setError] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const state = submission?.state;
  const closed = state === "closed";
  const waiting = ["pending", "executing", "failed"].includes(state);
  const entered = channels.every(([key]) => count[key].trim() !== "");
  const total = channels.reduce((sum, [key]) => sum + Number(count[key] || 0), 0);
  const step = closed ? 3 : waiting ? 2 : 1;

  useEffect(() => {
    if (busy || closed) return undefined;
    let active = true;
    async function checkStatus() {
      try {
        const response = await axiosClient.get("/daily-closing/submission", { params: { date } });
        if (active) {
          setSubmission(response.data);
          if (waiting && ["rejected", "expired"].includes(response.data.state)) setConfirmed(false);
          setLookupError("");
        }
      } catch (err) {
        if (active) setLookupError(err.response?.data?.message || "Unable to check closing status. Please refresh.");
      }
    }
    checkStatus();
    const timer = waiting ? window.setInterval(checkStatus, 20000) : null;
    return () => { active = false; window.clearInterval(timer); };
  }, [date, busy, closed, waiting, refresh]);

  async function submit(event) {
    event.preventDefault();
    if (busy || waiting || closed || !entered || !confirmed) return;
    setBusy(true);
    setError("");
    try {
      const response = await axiosClient.post("/daily-closing", {
        closing_date: date, ...count, counted_confirmed: true, notes: notes.trim(),
      });
      setSubmission(response.data.pending_approval
        ? { state: "pending", counted: total, request_code: response.data.request.request_code }
        : { state: "closed" });
      window.dispatchEvent(new Event("store-request-submitted"));
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err.response?.data?.message || "Check the closing status before submitting again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ol aria-label="Closing progress">
        {["Count money", "Get approval", "Day closed"].map((label, index) => (
          <li key={label} aria-current={step === index + 1 ? "step" : undefined}
            data-done={step > index + 1 || closed}>
            <span>{step > index + 1 || closed ? "✓" : index + 1}</span>{label}
          </li>
        ))}
      </ol>
      {(lookupError || (error && !waiting && !closed)) && <div role="alert" className="error-box">{lookupError || error}</div>}
      {!submission && !lookupError && <p role="status">Checking the business date…</p>}
      {(waiting || closed) && (
        <article className="sc-status" role="status">
          <span>{date} {submission.request_code && " · " + submission.request_code}</span>
          <h2>{closed ? "Day closed" : state === "failed" ? "Review needed" :
            state === "executing" ? "Finalising the closing" : "Waiting for approval"}</h2>
          {submission.counted != null && <strong>{money(submission.counted)} counted</strong>}
          <p>{closed ? "The closing has been recorded for this store and business date." :
            state === "failed" ? "The day is still open. Ask a manager or administrator to check this request in the Approval Centre before you enter another count." :
            "Ask a manager or administrator to open the Approval Centre and review this count. The day stays open until approval is complete."}</p>
          {!closed && submission.request_code &&
            <button type="button" onClick={() => window.dispatchEvent(new Event("open-approval-centre"))}>
              View my request
            </button>}
          {!closed && <small>This page checks for updates every 20 seconds. You can come back to this date at any time.</small>}
        </article>
      )}
      {(waiting || lookupError) && !closed && <button type="button" className="sc-refresh"
        onClick={() => setRefresh(value => value + 1)}>Check status</button>}
      {submission && !waiting && !closed && (
        <form onSubmit={submit}>
          {["rejected", "expired"].includes(state) && (
            <div className="warning-box">The previous count was {state}. {submission.reason} Review your figures and submit again.</div>
          )}
          <h2>Count each payment channel</h2>
          <p>Enter the amount you checked in Ghana cedis. Enter 0 for any channel you did not use.</p>
          <div className="sc-amounts">
            {channels.map(([key, label]) => (
              <label key={key}>{label}
                <input required type="number" inputMode="decimal" step="0.01" min="0" max="999999999.99"
                  disabled={busy} placeholder="0.00" value={count[key]} onChange={event => {
                    setConfirmed(false);
                    setCount({ ...count, [key]: event.target.value });
                  }} />
              </label>
            ))}
          </div>
          <div className="sc-total"><span>Total counted</span><strong>{money(total)}</strong></div>
          <label>Closing notes
            <textarea rows={3} disabled={busy} value={notes} maxLength={5000}
              placeholder="Explain any shortage, overage or unusual transaction."
              onChange={event => setNotes(event.target.value)} />
          </label>
          <label className="sc-confirm">
            <input type="checkbox" checked={confirmed} disabled={busy || !entered}
              onChange={event => setConfirmed(event.target.checked)} required />
            I counted the cash and checked the other payment channels.
          </label>
          <button disabled={!confirmed || !entered || busy} type="submit">
            {busy ? "Sending count…" : "Send count for approval"}
          </button>
          <small>A manager or administrator must approve this count to close the day.</small>
        </form>
      )}
    </>
  );
}
