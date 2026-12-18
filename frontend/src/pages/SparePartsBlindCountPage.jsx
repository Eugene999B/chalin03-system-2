import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/AuthContext";
import axiosClient from "../api/axiosClient";
import "./SparePartsBlindCountPage.css";

const API = "/spare-parts/stock-counts";
const EMPTY = [];
const PAGE_SIZE = 75;
const money = value => value == null ? "—" : "GH₵ " + Math.abs(Number(value)).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = value => value == null ? "—" : Number(value).toLocaleString("en-GH", { maximumFractionDigits: 0 });
const signed = (value, format = whole) => value == null ? "—" : (value > 0 ? "+" : value < 0 ? "−" : "") + format(Math.abs(value));
const tone = value => value < 0 ? "negative" : value > 0 ? "positive" : "neutral";
const percent = value => value == null ? "—" : Number(value).toLocaleString("en-GH", { maximumFractionDigits: 1 }) + "%";
const statusLabel = { draft: "In progress", submitted: "Review pending", reviewed: "Approved" };
const filters = [
  { value: "all", label: "All items" }, { value: "uncounted", label: "Not counted" },
  { value: "counted", label: "Counted" }, { value: "shortage", label: "Shortages" },
  { value: "overage", label: "Overages" }, { value: "matching", label: "Matching" },
  { value: "drift", label: "Movement / missing snapshot" }, { value: "cost", label: "Cost check needed" },
];
const reportFormats = [
  ["pdf", "PDF", "Executive report"], ["xlsx", "Excel", "Filterable item ledger"], ["docx", "Word", "Editable report"], ["csv", "CSV", "Raw data & sections"],
];
function dateLabel(value) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not recorded" : date.toLocaleString("en-GH", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra" });
}
async function errorText(error) {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()).message || "Request failed."; }
    catch { return "Request failed."; }
  }
  return data?.message || error?.message || "Request failed.";
}
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
function validateQuantity(raw) {
  return raw === "" || (/^\d+$/.test(raw) && Number.isSafeInteger(Number(raw)) && Number(raw) <= 1000000000);
}
function Stat({ label, value, detail, variant = "neutral" }) {
  return <div className={"blind-stat " + variant}>
    <span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}
  </div>;
}
function BarChart({ chart }) {
  const points = chart.points || [];
  const max = Math.max(1, ...points.map(p => Number(p.value) || 0));
  return <article className="blind-chart">
    <h4>{chart.title}</h4><p>{chart.note}</p>
    {points.length ? <div className="blind-chart-bars">{points.map((p, i) =>
      <div className="blind-chart-row" key={p.label + i}>
        <div className="blind-chart-label"><span title={p.label}>{p.label}</span><strong>{chart.unit === "GHS" ? money(p.value) : whole(p.value)}</strong></div>
        <div className="blind-chart-track"><span className={p.tone || "neutral"} style={{ width: Math.min(100, Number(p.value) / max * 100) + "%" }} /></div>
      </div>
    )}</div> : <p className="blind-empty-chart">No valued differences in this selection.</p>}
  </article>;
}
function OutcomeChart({ summary }) {
  const data = [
    ["Matched", summary.balanced, "matched"],
    ["Shortage", summary.shortage_items, "shortage"],
    ["Overage", summary.excess_items, "overage"],
    ["Not counted", summary.uncounted, "uncounted"],
  ];
  const total = summary.products || 1;
  return <article className="blind-chart blind-outcomes">
    <h4>Count outcome</h4><p>Every item belongs to one result. Uncounted stock is not a shortage.</p>
    <div className="blind-segments" role="img" aria-label={data.map(([label, v]) => label + ": " + v).join(", ")}>
      {data.map(([label, v, css]) => <span key={label} className={css} style={{ flexBasis: 100 * v / total + "%" }} />)}
    </div>
    <div className="blind-legend">{data.map(([label, value, css]) =>
      <div key={label}><span><i className={css} />{label}</span><strong>{whole(value)}</strong></div>)}</div>
    <div className="blind-chart-foot"><strong>{percent(summary.coverage_pct)} counted</strong><span>{percent(summary.match_pct)} matched among counted items</span></div>
  </article>;
}
function AnalysisDesk({ analysis }) {
  const s = analysis?.summary;
  if (!s) return null;
  return <section className="blind-analysis">
    <div className="blind-block-title"><div><h3>Reconciliation overview</h3><p>Physical count compared with the frozen opening inventory.</p></div><span className="blind-chip">GHS · Opening cost</span></div>
    <div className="blind-impact">
      <div className={"blind-net " + tone(s.net_variance_cost)}>
        <span>Net inventory cost difference</span><strong>{signed(s.net_variance_cost, money)}</strong>
        <p>{whole(s.net_variance_units)} net units · {money(s.absolute_variance_cost)} gross exposure</p>
      </div>
      <div className="blind-impact-pair">
        <Stat label="Shortage at cost" value={money(s.shortage_cost)} detail={whole(s.shortage_units) + " missing units · " + whole(s.shortage_items) + " items"} variant="negative" />
        <Stat label="Overage at cost" value={money(s.excess_cost)} detail={whole(s.excess_units) + " extra units · " + whole(s.excess_items) + " items"} variant="positive" />
      </div>
    </div>
    <div className="blind-stats">
      <Stat label="Opening value · counted" value={money(s.opening_counted_cost)} detail={whole(s.expected_units) + " opening units"} />
      <Stat label="Physical value · counted" value={money(s.physical_counted_cost)} detail={whole(s.counted_units) + " units physically counted"} />
      <Stat label="Potential selling-value difference" value={signed(s.net_variance_retail, money)} detail="Not revenue, cash or profit" variant={tone(s.net_variance_retail)} />
      <Stat label="Gross variance to opening cost" value={percent(s.absolute_variance_cost_pct)} detail="Shortage + overage; counted items only" />
      <Stat label="Uncounted opening value" value={money(s.uncounted_opening_cost)} detail={whole(s.uncounted) + " items excluded from variance"} variant={s.uncounted ? "warning" : "neutral"} />
      <Stat label="Movement / cost exceptions" value={whole(s.changed_during_count)} detail={whole(s.missing_submit_snapshot) + " missing submit snapshots; " + whole(s.discrepancies_without_cost) + " unvalued discrepancies"} variant="warning" />
    </div>
    <div className="blind-chart-grid">
      <OutcomeChart summary={s} />
      {(analysis.charts || []).filter(chart => chart.title !== "Count outcome by item").map(chart => <BarChart chart={chart} key={chart.title} />)}
    </div>
    <details className="blind-expand" open>
      <summary>Management findings &amp; next actions</summary>
      <div className="blind-findings">
        {(analysis.findings || []).map(item => <article key={item.topic}>
          <h4>{item.topic}</h4><p>{item.explanation}</p><div><strong>Next action</strong> {item.action}</div>
        </article>)}
      </div>
    </details>
    {!!analysis.categories?.length && <details className="blind-expand">
      <summary>Category reconciliation ({whole(analysis.categories.length)})</summary>
      <div className="blind-table-wrap category"><table className="blind-table"><thead><tr>
        <th>Category</th><th>Counted / total</th><th>Missing</th><th>Extra</th><th>Shortage cost</th><th>Overage cost</th><th>Net cost</th><th>Gross exposure</th>
      </tr></thead><tbody>{analysis.categories.map(item => <tr key={item.category}>
        <td data-label="Category"><strong>{item.category}</strong></td>
        <td data-label="Counted / total">{whole(item.counted)} / {whole(item.products)}</td>
        <td data-label="Missing">{whole(item.shortage_units)}</td><td data-label="Extra">{whole(item.excess_units)}</td>
        <td data-label="Shortage cost" className="blind-loss">{money(item.shortage_cost)}</td>
        <td data-label="Overage cost" className="blind-gain">{money(item.excess_cost)}</td>
        <td data-label="Net cost" className={"blind-value " + tone(item.net_variance_cost)}>{signed(item.net_variance_cost, money)}</td>
        <td data-label="Gross exposure">{money(item.absolute_variance_cost)}</td>
      </tr>)}</tbody></table></div>
    </details>}
    <p className="blind-basis">{s.reconciliation_note}</p>
  </section>;
}
export default function SparePartsBlindCountPage() {
  const { branchId, branchName, branchCode } = useAuth();
  const [sessions, setSessions] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [draft, setDraft] = useState({});
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewNotes, setReviewNotes] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [loading, setLoading] = useState(true);

  const loadSessions = useCallback(async () => {
    try {
      const result = (await axiosClient.get(API)).data;
      setSessions(result.sessions || []);
    } catch (err) { setError(await errorText(err)); }
    finally { setLoading(false); }
  }, []);
  const openCount = useCallback(async id => {
    if (!id) return;
    const result = (await axiosClient.get(API + "/" + id)).data;
    setActiveId(Number(id));
    setDetail(result);
    setDraft({});
  }, []);
  const resetView = () => {
    setQuery(""); setFilter("all"); setCategory("all"); setSort("name"); setPage(0); setReviewNotes("");
  };
  useEffect(() => {
    setActiveId(null); setDetail(null); setSessions([]); setLoading(true); setDraft({});
    setQuery(""); setFilter("all"); setCategory("all"); setSort("name"); setPage(0); setReviewNotes(""); setError(""); setNotice("");
    loadSessions();
  }, [branchId, loadSessions]);

  const rows = detail?.items || EMPTY;
  const revealed = Boolean(detail && detail.session.status !== "draft");
  const reportRows = detail?.analysis?.lines || EMPTY;
  const reportByProduct = useMemo(() => new Map(reportRows.map(item => [String(item.product_id), item])), [reportRows]);
  const rowsByProduct = useMemo(() => new Map(rows.map(item => [String(item.product_id), item])), [rows]);
  const currentValue = row => Object.prototype.hasOwnProperty.call(draft, String(row.product_id))
    ? draft[String(row.product_id)] : String(row.counted_qty ?? "");
  const enteredCount = rows.filter(row => currentValue(row) !== "").length;
  const notCounted = rows.length - enteredCount;
  const completion = rows.length ? enteredCount / rows.length * 100 : 0;
  const changes = useMemo(() => Object.entries(draft).filter(([id, value]) => {
    const item = rowsByProduct.get(id);
    return item && value !== String(item.counted_qty ?? "");
  }), [draft, rowsByProduct]);
  const categories = useMemo(() => [...new Set(rows.map(row => row.category || "Uncategorised"))].sort((a,b) => a.localeCompare(b)), [rows]);
  const visible = useMemo(() => {
    const list = rows.filter(row => {
      const term = query.trim().toLowerCase();
      if (term && ![row.name, row.barcode, row.category, row.product_id, row.size]
        .some(value => String(value || "").toLowerCase().includes(term))) return false;
      if (category !== "all" && (row.category || "Uncategorised") !== category) return false;
      const result = reportByProduct.get(String(row.product_id));
      const hasCount = revealed ? result?.counted : (Object.prototype.hasOwnProperty.call(draft, String(row.product_id))
        ? draft[String(row.product_id)] !== "" : row.counted_qty != null);
      if (filter === "uncounted") return !hasCount;
      if (filter === "counted") return hasCount;
      if (filter === "shortage") return result?.shortage_qty > 0;
      if (filter === "overage") return result?.excess_qty > 0;
      if (filter === "matching") return result?.counted && result?.variance === 0;
      if (filter === "drift") return result?.movement_flag || result?.submission_snapshot_missing;
      if (filter === "cost") return result?.counted && result?.cost_flag;
      return true;
    });
    if (revealed && sort !== "name") list.sort((a,b) => {
      const x = reportByProduct.get(String(a.product_id)), y = reportByProduct.get(String(b.product_id));
      const key = sort === "shortage" ? "shortage_cost" : sort === "overage" ? "excess_cost" : "absolute_variance_cost";
      return (Number(y?.[key]) || 0) - (Number(x?.[key]) || 0) || Number(a.product_id)-Number(b.product_id);
    });
    return list;
  }, [rows, query, category, filter, sort, reportByProduct, draft, revealed]);
  const numPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const activePage = Math.min(page, numPages - 1);
  const pageRows = visible.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);

  function canLeave() {
    return !changes.length || window.confirm("You have unsaved count entries. Leave this count without saving them?");
  }
  async function startCount() {
    if (!canLeave()) return;
    setBusy("new"); setError(""); setNotice("");
    try {
      const name = newTitle.trim() || "Stock Count - " + new Date().toLocaleDateString("en-GB", {timeZone:"Africa/Accra"});
      if(name.length<4)throw new Error("Enter a count name of at least four characters.");
      const response = (await axiosClient.post(API, { title: name })).data;
      await loadSessions();
      await openCount(response.count_id);
      resetView(); setNewTitle("");
      setNotice("Blind count started. System quantities and prices are hidden.");
    } catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  async function chooseCount(id) {
    if (Number(activeId)===Number(id) || !canLeave()) return;
    setBusy("open"); setError(""); setNotice("");
    try { await openCount(id); resetView(); }
    catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  function changeQuantity(id, value) {
    setDraft(prev => ({ ...prev, [String(id)]: value }));
    setError("");
  }
  function changedEntries() {
    const entries = [];
    for (const [id, value] of changes) {
      const raw = String(value).trim();
      if (!validateQuantity(raw)) throw new Error("Enter whole quantities only. Leave blank for Not Counted.");
      entries.push({ product_id: Number(id), counted_qty: raw === "" ? null : Number(raw) });
    }
    return entries;
  }
  async function persistEntries(entries) {
    for (let index = 0; index < entries.length; index += 250) {
      await axiosClient.put(API + "/" + activeId + "/entries", { entries: entries.slice(index, index + 250) });
    }
  }
  async function saveProgress() {
    setBusy("save"); setError(""); setNotice("");
    try {
      const entries = changedEntries();
      if (entries.length) await persistEntries(entries);
      await openCount(activeId); await loadSessions();
      setNotice("Quantities saved. Resume this count whenever you are ready.");
    } catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  async function finishCount() {
    let entries;
    try { entries = changedEntries(); }
    catch (err) { setError(err.message); return; }
    if (!window.confirm("Confirm and submit " + enteredCount + " counted item(s)? " + notCounted + " item(s) will be marked Not Counted, not zero or shortage. System quantities will be revealed, and the count cannot be edited after submission. Inventory will not change.")) return;
    setBusy("finish"); setError(""); setNotice("");
    try {
      if (entries.length) await persistEntries(entries);
      const response = (await axiosClient.post(API + "/" + activeId + "/submit")).data;
      await openCount(activeId); await loadSessions(); resetView();
      setNotice(response.message);
    } catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  async function reviewCount() {
    if (!detail?.session?.can_review) return;
    const self=detail.session.review_mode==="self";
    if (!window.confirm(self?"Approve your own submitted count? The audit trail will identify this as manager self-approval, not independent verification. No stock is adjusted.":"Approve this submitted stock count? This records review evidence only and does not adjust stock.")) return;
    setBusy("review"); setError(""); setNotice("");
    try {
      const response = (await axiosClient.post(API + "/" + activeId + "/review", {notes:reviewNotes.trim()})).data;
      await openCount(activeId); await loadSessions(); setReviewNotes("");
      setNotice(response.message);
    } catch(err){setError(await errorText(err));}
    finally {setBusy("");}
  }
  async function exportReport(format) {
    setBusy(format); setError(""); setNotice("");
    try {
      const response = await axiosClient.get(API + "/" + activeId + "/export", { params: { format }, responseType: "blob" });
      downloadBlob(response.data, "chalin03-blind-count-" + activeId + "." + format);
      setNotice(format.toUpperCase() + " reconciliation report downloaded.");
    } catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }

  return <main className="blind-page">
    <header className="blind-hero">
      <div><div className="blind-eyebrow">Spare parts · Inventory control</div>
        <h1>Blind stock count</h1><p>Count what is physically present, then reconcile quantities and financial exposure against the system snapshot.</p>
      </div>
      <div className="blind-store"><small>Current store</small><strong>{branchCode || "Store"} · {branchName || "Selected branch"}</strong><span>Branch-scoped audit evidence</span></div>
    </header>
    {error && <div className="blind-alert error" role="alert">{error}</div>}
    {notice && <div className="blind-alert success" role="status">{notice}</div>}
    <section className="blind-workspace">
      <aside className="blind-aside">
        <div className="blind-pane-title"><h2>Count sessions</h2><span>{whole(sessions.length)} recent</span></div>
        <div className="blind-start">
          <label htmlFor="blind-name">New count name <small>Optional</small></label>
          <input id="blind-name" value={newTitle} onChange={e=>setNewTitle(e.target.value)} maxLength={150} placeholder="e.g. December warehouse audit" disabled={Boolean(busy)} />
          <button type="button" disabled={Boolean(busy)} onClick={startCount}>{busy==="new"?"Creating…":"+ Start new count"}</button>
        </div>
        <div className="blind-sessions">
          {loading && <p className="blind-empty">Loading count sessions…</p>}
          {!loading && sessions.length === 0 && <p className="blind-empty">No counts yet. Start one when ready.</p>}
          {sessions.map(session => {
            const completion = session.total_items ? session.completed_items/session.total_items*100:0;
            return <button key={session.id} type="button" className={"blind-session " + (Number(activeId) === Number(session.id) ? "active" : "")}
              disabled={Boolean(busy)} onClick={()=>chooseCount(session.id)}>
              <span className="blind-session-meta"><small>#{session.id} · {new Date(session.created_at).toLocaleDateString("en-GH",{timeZone:"Africa/Accra"})}</small><span className={"blind-tag "+session.status}>{statusLabel[session.status] || session.status}</span></span>
              <strong>{session.title}</strong>
              <span className="blind-session-progress"><span style={{width:completion+"%"}} /></span>
              <small>{whole(session.completed_items)} / {whole(session.total_items)} counted</small>
            </button>;
          })}
        </div>
      </aside>
      <section className="blind-content">
        {!detail ? <div className="blind-welcome">
          <div className="blind-welcome-mark" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
          <h2>Start with a physical count</h2><p>Choose an existing session or create your first count. Opening quantities and valuation remain hidden until submitted.</p>
          <button type="button" onClick={startCount} disabled={Boolean(busy)}>Start new count</button>
        </div> : <>
          <div className="blind-section-head"><div>
            <span className="blind-eyebrow">Count #{detail.session.id}</span><h2>{detail.session.title}</h2>
            <p>Opened {dateLabel(detail.session.created_at)}{revealed && " · Submitted "+dateLabel(detail.session.submitted_at)}</p>
          </div><span className={"blind-tag "+detail.session.status}>{statusLabel[detail.session.status]}</span></div>
          <div className="blind-workflow" aria-label="Count workflow">
            <div className={revealed?"complete":"current"}><i>{revealed?"✓":"1"}</i><span><strong>Physical count</strong><small>{revealed?"Submitted":"System quantities hidden"}</small></span></div>
            <span className="blind-step-line"/>
            <div className={revealed?"complete":""}><i>{revealed?"✓":"2"}</i><span><strong>Reconciliation</strong><small>{revealed?"Analysis available":"After confirmation"}</small></span></div>
            <span className="blind-step-line"/>
            <div className={detail.session.status==="reviewed"?"complete":revealed?"current":""}><i>{detail.session.status==="reviewed"?"✓":"3"}</i><span><strong>Management approval</strong><small>{detail.session.status==="reviewed"?"Approved":"Manager / administrator"}</small></span></div>
          </div>
          {!revealed ? <div className="blind-progress">
            <div className="blind-progress-ring" style={{"--progress":completion+"%"}} role="img" aria-label={Math.round(completion)+" percent counted"}><div><strong>{Math.round(completion)}%</strong><small>Counted</small></div></div>
            <div className="blind-progress-main"><h3>Counting progress</h3><p>Leave an item blank when it has not been checked. Enter <strong>0</strong> only when you physically checked and found none.</p>
              <div className="blind-progress-bar"><span style={{width:completion+"%"}}/></div>
              <div className="blind-progress-head"><strong>{whole(enteredCount)} counted</strong><span>{whole(notCounted)} remaining · {whole(rows.length)} total</span></div>
            </div>
            <div className="blind-saved"><strong>{changes.length?whole(changes.length)+" unsaved":"All entries saved"}</strong><span>{changes.length?"Save before changing sessions":"Stock is still hidden"}</span></div>
          </div> : <>
            <div className="blind-report-toolbar">
              <div><h3>Download reconciliation report</h3><p>Executive charts, detailed differences, financial totals, category analysis and approval evidence.</p></div>
              <div className="blind-download-buttons">{reportFormats.map(([format,label,description])=><button key={format} type="button" disabled={Boolean(busy)} onClick={()=>exportReport(format)}><strong>{busy===format?"Preparing…":label}</strong><small>{description}</small></button>)}</div>
            </div>
            <AnalysisDesk analysis={detail.analysis}/>
          </>}
          <div className="blind-block-title blind-ledger-title"><div><h3>{revealed?"Item reconciliation ledger":"Physical count register"}</h3><p>{revealed?"System quantities at opening and submission; physical quantities and signed cost differences.":"Enter the physical quantity. No system quantity or price is displayed."}</p></div></div>
          <div className="blind-toolbar">
            <label className="blind-search"><span>Find an item</span><input type="search" placeholder="Product, barcode, size or ID…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
            <label><span>Category</span><select value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}><option value="all">All categories</option>{categories.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
            <label><span>Status</span><select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{filters.filter(item=>revealed||["all","uncounted","counted"].includes(item.value)).map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            {revealed&&<label><span>Sort by</span><select value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="name">Product name</option><option value="impact">Highest cost exposure</option><option value="shortage">Highest shortage cost</option><option value="overage">Highest overage cost</option></select></label>}
          </div>
          <div className="blind-list-info"><span>{visible.length?whole(activePage*PAGE_SIZE+1)+"–"+whole(Math.min((activePage+1)*PAGE_SIZE,visible.length))+" of "+whole(visible.length):"0 matching items"}</span>{revealed&&<span>Difference = physical − opening system</span>}</div>
          <div className={"blind-table-wrap "+(revealed?"reconciled":"counting")}>
            <table className="blind-table">
              <thead><tr><th>Spare part</th>{revealed?<><th>System<br/>opening</th><th>Physical<br/>count</th><th>Unit<br/>difference</th><th>Unit cost<br/>(GHS)</th><th>Cost difference<br/>(GHS)</th><th>System<br/>at submit</th><th>Review status</th></>:<><th>Physical quantity</th><th>Count status</th></>}</tr></thead>
              <tbody>{pageRows.map(row=>{
                const result=reportByProduct.get(String(row.product_id));
                const value=currentValue(row);
                const isCounted=value!=="";
                return <tr key={row.product_id} className={revealed?(result?.variance<0?"is-shortage":result?.variance>0?"is-excess":""):isCounted?"is-entered":""}>
                  <td data-label="Spare part"><strong>{row.name}</strong><small>#{row.product_id}{row.barcode?" · "+row.barcode:""}{row.size?" · "+row.size:""}</small><small>{row.category||"Uncategorised"}</small></td>
                  {revealed?<><td data-label="System opening">{whole(result?.expected)}</td>
                    <td data-label="Physical count">{whole(result?.actual)}</td>
                    <td data-label="Unit difference" className={"blind-value "+tone(result?.variance)}>{signed(result?.variance)}{result?.counted&&result.difference_pct!=null&&<small>{signed(result.difference_pct,percent)}</small>}</td>
                    <td data-label="Unit cost">{money(result?.unit_cost)}</td>
                    <td data-label="Cost difference" className={"blind-value "+tone(result?.net_variance_cost)}>{signed(result?.net_variance_cost,money)}</td>
                    <td data-label="System at submit">{whole(result?.system_at_submit)}{result?.movement_flag&&<small>Movement {signed(result.stock_movement_during_count)}</small>}</td>
                    <td data-label="Review status"><span className={"blind-pill "+(result?.counted?tone(result.variance):"warning")}>{result?.status||"Not Counted"}</span>{result?.risk&&result.risk!=="Balanced"&&result.risk!=="Not Counted"&&<small>{result.risk}</small>}</td>
                  </>:<><td data-label="Physical quantity"><input type="number" inputMode="numeric" pattern="[0-9]*" min="0" max="1000000000" step="1" disabled={Boolean(busy)}
                      value={value} placeholder="—" aria-label={"Physical quantity of "+row.name} onChange={e=>changeQuantity(row.product_id,e.target.value)}
                      aria-invalid={!validateQuantity(value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.closest("tr")?.nextElementSibling?.querySelector('input[type="number"]')?.focus();}}}/></td>
                    <td data-label="Count status"><span className={"blind-pill "+(isCounted?"positive":"warning")}>{isCounted?"Counted":"Not counted"}</span></td></>}
                </tr>;
              })}</tbody>
            </table>
            {!pageRows.length&&<div className="blind-empty">No items match the selected filters.</div>}
          </div>
          {numPages>1&&<nav className="blind-pagination" aria-label="Item pages"><button type="button" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>← Previous</button><span>Page {activePage+1} of {numPages}</span><button type="button" disabled={activePage+1>=numPages} onClick={()=>setPage(activePage+1)}>Next →</button></nav>}
          {!revealed?<div className="blind-actions"><p><strong>{whole(changes.length)} unsaved changes</strong><span>Blank ≠ zero. Submission is final.</span></p>
            <button type="button" className="secondary" onClick={saveProgress} disabled={Boolean(busy)||!changes.length}>{busy==="save"?"Saving…":"Save progress"}</button>
            <button type="button" className="primary" onClick={finishCount} disabled={Boolean(busy)}>{busy==="finish"?"Submitting…":"Finish Count & View Results"}</button></div>
          : <section className="blind-review">
            <div className="blind-block-title"><div><h3>Management approval &amp; audit trail</h3><p>Confirmation records audit evidence only; no inventory quantity is changed.</p></div><span className={"blind-tag "+detail.session.status}>{statusLabel[detail.session.status]}</span></div>
            <dl className="blind-audit-meta"><div><dt>Created by</dt><dd>{detail.session.created_by_name||"Not recorded"}</dd><small>{dateLabel(detail.session.created_at)}</small></div>
              <div><dt>Submitted by</dt><dd>{detail.session.submitted_by_name||"Not recorded"}</dd><small>{dateLabel(detail.session.submitted_at)}</small></div>
              <div><dt>Reviewed by</dt><dd>{detail.session.reviewed_by_name||"Pending"}</dd><small>{detail.session.reviewed_at?dateLabel(detail.session.reviewed_at):"Awaiting approval"}</small></div></dl>
            {detail.session.status==="reviewed"?<div className="blind-reviewed"><strong>{detail.session.review_mode==="self"?"Manager self-approval (not independent)":detail.session.review_mode==="independent"?"Independent approval":"Approval recorded"}</strong><p>{detail.session.review_notes||"No notes recorded."}</p></div>
              :detail.session.can_review?<div className="blind-review-form"><label htmlFor="blind-review-notes">Approval notes</label><textarea id="blind-review-notes" value={reviewNotes} onChange={e=>setReviewNotes(e.target.value)} maxLength={2000} placeholder="Record discrepancies verified, movement evidence checked and next actions." disabled={Boolean(busy)} /><button type="button" disabled={Boolean(busy)||reviewNotes.trim().length<8} onClick={reviewCount}>{busy==="review"?"Recording…":detail.session.review_mode==="self"?"Approve my stock count":"Approve stock count"}</button>{detail.session.review_mode==="self"&&<p className="blind-review-note">You can approve your own count as manager. Your approval will be recorded as self-approval, not independent verification.</p>}</div>
              :<p className="blind-review-note">A manager or eligible administrator must approve the submitted count. You can still download the report while approval is pending.</p>}
          </section>}
        </>}
      </section>
    </section>
  </main>;
}
