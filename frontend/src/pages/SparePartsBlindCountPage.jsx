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
    <div className="blind-block-title"><div><h3>Reconciliation overview</h3><p>Adjusted physical quantities compared with the applicable system snapshot.</p></div><span className="blind-chip">GHS · Opening cost</span></div>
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
      <Stat label="System comparison value · counted" value={money(s.comparison_counted_cost??s.opening_counted_cost)} detail={whole(s.expected_units) + " comparison units"} />
      <Stat label="Adjusted physical value · counted" value={money(s.physical_counted_cost)} detail={whole(s.counted_units) + " units physically counted"} />
      <Stat label="Potential selling-value difference" value={signed(s.net_variance_retail, money)} detail="Not revenue, cash or profit" variant={tone(s.net_variance_retail)} />
      <Stat label="Gross variance to comparison value" value={percent(s.absolute_variance_cost_pct)} detail="Shortage + overage; counted items only" />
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
function CountActions({ changesCount, busy, canEdit, onSave, onFinish }) {
  const [expanded, setExpanded] = useState(false);
  const unsavedLabel = whole(changesCount) + (changesCount === 1 ? " unsaved change" : " unsaved changes");

  return <div className={"blind-actions " + (expanded ? "is-expanded" : "is-collapsed")}>
    <button type="button" className="blind-actions-toggle" aria-expanded={expanded} aria-controls="blind-count-action-controls"
      onClick={() => setExpanded(value => !value)}>
      <span className="blind-actions-chevron" aria-hidden="true">{expanded ? "⌄" : "⌃"}</span>
      <span>{expanded ? "Hide count actions" : "Count actions"}</span>
      {!expanded && <strong className={changesCount ? "has-changes" : ""}>{unsavedLabel}</strong>}
    </button>
    <div id="blind-count-action-controls" className="blind-action-controls" hidden={!expanded}>
      <p><strong>{unsavedLabel}</strong><span>Blank ≠ zero. Submission is final.</span></p>
      <button type="button" className="secondary" onClick={onSave} disabled={Boolean(busy)||!canEdit||!changesCount}>{busy==="save"?"Saving…":"Save progress"}</button>
      <button type="button" className="primary" onClick={onFinish} disabled={Boolean(busy)||!canEdit}>{busy==="finish"?"Submitting…":"Finish Count & View Results"}</button>
    </div>
  </div>;
}

export default function SparePartsBlindCountPage() {
  const { user,branchId }=useAuth();
  return <PrivateCountWorkspace key={String(user?.id)+":"+String(branchId)}/>;
}
function PrivateCountWorkspace() {
  const { user,branchId, branchName, branchCode } = useAuth();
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
  const [sessionView,setSessionView]=useState("mine");
  const [sharingOpen,setSharingOpen]=useState(false);
  const [sharing,setSharing]=useState(null);
  const [recipient,setRecipient]=useState("");
  const [shareSearch,setShareSearch]=useState("");
  const [shareBusy,setShareBusy]=useState(false);
  const [shareError,setShareError]=useState("");

  const loadSessions = useCallback(async () => {
    try {
      const result = (await axiosClient.get(API)).data;
      const next=(result.sessions||[]).filter(session=>[0,1,true,false,"0","1"].includes(session.is_owner));
      setSessions(next);
      return next;
    } catch (err) { setError(await errorText(err)); }
    finally { setLoading(false); }
  }, []);
  const openCount = useCallback(async id => {
    if (!id) return;
    const result = (await axiosClient.get(API + "/" + id)).data;
    if(typeof result.session?.is_owner!=="boolean")throw new Error("Private stock-count service is updating. Please refresh shortly.");
    setActiveId(Number(id));
    setDetail(result);
    setDraft({});
    setSharingOpen(false);setSharing(null);setRecipient("");setShareSearch("");setShareError("");
    setSessionView(result.session.is_owner?"mine":"shared");
  }, []);
  const resetView = () => {
    setQuery(""); setFilter("all"); setCategory("all"); setSort("name"); setPage(0); setReviewNotes("");
  };
  useEffect(() => {
    setActiveId(null); setDetail(null); setSessions([]); setLoading(true); setDraft({});
    setQuery(""); setFilter("all"); setCategory("all"); setSort("name"); setPage(0); setReviewNotes(""); setError(""); setNotice("");
    loadSessions();
  }, [branchId, loadSessions]);

  // A grant can be revoked in another account. Revalidate the selected shared
  // session on focus and periodically, rather than retaining stale report data.
  const sharedActive=Boolean(detail&&!detail.session.is_owner&&activeId);
  useEffect(()=>{
    if(!sharedActive)return;
    let stopped=false;
    async function verifyAccess(){
      try{
        const result=await axiosClient.get(API+"/"+activeId+"/visibility");
        if(!stopped&&!result.data?.accessible)throw new Error("Access revoked");
      }catch(err){
        if(stopped)return;
        if(err.response?.status===404||err.response?.status===403||err.message==="Access revoked"){
          setDetail(null);setActiveId(null);setDraft({});
          setError("You no longer have access to this stock count.");
          void loadSessions();
        }
      }
    }
    const check=()=>{if(document.visibilityState==="visible")void verifyAccess();};
    window.addEventListener("focus",check);
    document.addEventListener("visibilitychange",check);
    const timer=window.setInterval(check,30000);
    return ()=>{stopped=true;window.removeEventListener("focus",check);document.removeEventListener("visibilitychange",check);window.clearInterval(timer);};
  },[activeId,sharedActive,loadSessions]);

  // Refresh only server-saved quantities and their movement projections.
  // Never replace unsaved input, search, filters or the currently focused field.
  const trackDraft=Boolean(detail?.session?.can_edit&&detail.session.status==="draft"&&activeId&&!busy);
  useEffect(()=>{
    if(!trackDraft)return;
    let stopped=false,running=false;
    async function refreshMovements(){
      if(stopped||running||document.visibilityState!=="visible")return;
      running=true;
      try{
        const next=(await axiosClient.get(API+"/"+activeId)).data;
        if(!stopped&&next.session?.is_owner&&next.session.status==="draft"&&Array.isArray(next.items)){
          setDetail(prev=>prev?.session.id===next.session.id&&prev.session.status==="draft"?{...prev,items:next.items}:prev);
        }
      }catch{/* A transient network failure must not erase the user's draft. */}
      finally{running=false;}
    }
    const timer=window.setInterval(refreshMovements,10000);
    window.addEventListener("focus",refreshMovements);
    document.addEventListener("visibilitychange",refreshMovements);
    return ()=>{stopped=true;window.clearInterval(timer);window.removeEventListener("focus",refreshMovements);document.removeEventListener("visibilitychange",refreshMovements);};
  },[activeId,trackDraft]);

  const ownedSessions=sessions.filter(session=>Boolean(Number(session.is_owner)));
  const sharedSessions=sessions.filter(session=>!Number(session.is_owner));
  const shownSessions=sessionView==="mine"?ownedSessions:sharedSessions;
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
    return item && (value !== String(item.counted_qty ?? "") || (value!==""&&(item.movement_baseline_missing||Number(item.recorded_movement_since_save||0)!==0)));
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
      setNotice("Your private count is ready. No one else can view or edit it while you count.");
    } catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  async function chooseCount(id) {
    if (Number(activeId)===Number(id) || !canLeave() || shareBusy) return;
    setBusy("open"); setError(""); setNotice("");
    try { await openCount(id); resetView(); }
    catch (err) { setError(await errorText(err)); }
    finally { setBusy(""); }
  }
  function changeQuantity(id, value) {
    if(!detail?.session?.can_edit)return;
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
    if(!detail?.session?.can_edit)return;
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
    if(!detail?.session?.can_edit)return;
    let entries;
    try { entries = changedEntries(); }
    catch (err) { setError(err.message); return; }
    if (!window.confirm("Confirm and submit " + enteredCount + " counted item(s)? " + notCounted + " item(s) will be marked Not Counted, not zero or shortage. You will see the analysis, and the count cannot be edited after submission. It stays private until you share it. Inventory will not change.")) return;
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
  async function readSharing(){
    const result=(await axiosClient.get(API+"/"+activeId+"/access")).data;
    setSharing(result);setRecipient("");setShareSearch("");
  }
  async function openSharing(){
    if(!detail?.session?.can_manage_sharing)return;
    if(sharingOpen){setSharingOpen(false);return;}
    setSharingOpen(true);setShareBusy(true);setShareError("");
    try{await readSharing();}catch(err){setShareError(await errorText(err));}
    finally{setShareBusy(false);}
  }
  async function grantAccess(){
    if(!detail?.session?.can_manage_sharing||!recipient||shareBusy)return;
    setShareBusy(true);setShareError("");setNotice("");
    try{
      const result=(await axiosClient.put(API+"/"+activeId+"/access/"+recipient)).data;
      await readSharing();setNotice(result.message);
    }catch(err){setShareError(await errorText(err));}finally{setShareBusy(false);}
  }
  async function revokeAccess(viewer){
    if(!detail?.session?.can_manage_sharing||shareBusy||!window.confirm("Remove "+viewer.name+"'s access to this count? Future views, downloads and approvals will be blocked. Files already downloaded cannot be recalled."))return;
    setShareBusy(true);setShareError("");setNotice("");
    try{
      const result=(await axiosClient.delete(API+"/"+activeId+"/access/"+viewer.user_id)).data;
      await readSharing();setNotice(result.message);
    }catch(err){setShareError(await errorText(err));}finally{setShareBusy(false);}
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

  const eligible=(sharing?.eligible_users||[]).filter(person=>!shareSearch.trim()||[person.name,person.role].some(value=>String(value||"").toLowerCase().includes(shareSearch.trim().toLowerCase())));
  const shareCount=sharing?.shared_with?.length||0;
  return <main className="blind-page">
    <header className="blind-hero">
      <div><div className="blind-eyebrow">Spare parts · Inventory control</div>
        <h1>My blind stock count</h1><p>Your private counting workspace. Reconcile physical stock, then choose who can see your results.</p>
      </div>
      <div className="blind-store"><small>Current store</small><strong>{branchCode || "Store"} · {branchName || "Selected branch"}</strong><span>{user?.full_name||user?.username||"My account"} · Personal workspace</span></div>
    </header>
    {error && <div className="blind-alert error" role="alert">{error}</div>}
    {notice && <div className="blind-alert success" role="status">{notice}</div>}
    <section className="blind-workspace">
      <aside className="blind-aside">
        <div className="blind-pane-title"><h2>Count sessions</h2><button className="blind-refresh" type="button" title="Refresh sessions" disabled={loading||Boolean(busy)||shareBusy} onClick={loadSessions}>Refresh</button></div>
        <div className="blind-start">
          <label htmlFor="blind-name">New count name <small>Optional</small></label>
          <input id="blind-name" value={newTitle} onChange={e=>setNewTitle(e.target.value)} maxLength={150} placeholder="e.g. December warehouse audit" disabled={Boolean(busy)} />
          <button type="button" disabled={Boolean(busy)||shareBusy} onClick={startCount}>{busy==="new"?"Creating…":"+ Start private count"}</button>
        </div>
        <div className="blind-session-tabs" aria-label="Count visibility">
          <button type="button" aria-pressed={sessionView==="mine"} onClick={()=>setSessionView("mine")}>My counts <span>{whole(ownedSessions.length)}</span></button>
          <button type="button" aria-pressed={sessionView==="shared"} onClick={()=>{setSessionView("shared");void loadSessions();}}>Shared with me <span>{whole(sharedSessions.length)}</span></button>
        </div>
        <div className="blind-sessions">
          {loading && <p className="blind-empty">Loading count sessions…</p>}
          {!loading && shownSessions.length === 0 && <p className="blind-empty">{sessionView==="mine"?"You have no counts yet. Start a private count when ready.":"No submitted counts have been shared with you."}</p>}
          {shownSessions.map(session => {
            const completion = session.total_items ? session.completed_items/session.total_items*100:0;
            return <button key={session.id} type="button" className={"blind-session " + (Number(activeId) === Number(session.id) ? "active" : "")}
              disabled={Boolean(busy)||shareBusy} onClick={()=>chooseCount(session.id)}>
              <span className="blind-session-meta"><small>#{session.id} · {new Date(session.created_at).toLocaleDateString("en-GH",{timeZone:"Africa/Accra"})}</small><span className={"blind-tag "+session.status}>{statusLabel[session.status] || session.status}</span></span>
              <strong>{session.title}</strong>
              <small>{Number(session.is_owner)?"Your count":"Shared by "+(session.created_by_name||"the owner")}</small>
              <span className="blind-session-progress"><span style={{width:completion+"%"}} /></span>
              <small>{whole(session.completed_items)} / {whole(session.total_items)} counted</small>
            </button>;
          })}
        </div>
      </aside>
      <section className="blind-content">
        {!detail ? <div className="blind-welcome">
          <div className="blind-welcome-mark" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
          <h2>Your own counting workspace</h2><p>Start an individual count or open one shared with you. While counting, only you can view your entries. Share the results after submission.</p>
          <button type="button" onClick={startCount} disabled={Boolean(busy)}>Start new count</button>
        </div> : <>
          <div className="blind-section-head"><div>
            <span className="blind-eyebrow">Count #{detail.session.id}</span><h2>{detail.session.title}</h2>
            <p>{detail.session.is_owner?"Your count":"Shared by "+(detail.session.created_by_name||"the owner")} · Opened {dateLabel(detail.session.created_at)}{revealed && " · Submitted "+dateLabel(detail.session.submitted_at)}</p>
          </div><span className={"blind-tag "+detail.session.status}>{statusLabel[detail.session.status]}</span></div>
          <section className="blind-privacy">
            <div className="blind-privacy-head">
              <div className="blind-privacy-symbol" aria-hidden="true">{detail.session.is_owner?"🔒":"⇄"}</div>
              <div><h3>{detail.session.is_owner?(revealed?"Control who can see your count":"Private to you"):"Shared access"}</h3>
                <p>{detail.session.is_owner?(revealed?"Only you and the users you personally grant access can open this report.":"Only you can see or edit this draft. You can share results after submission."):"You can view and download this submitted count. Only its owner can change sharing access."}</p>
              </div>
              {detail.session.can_manage_sharing&&<button type="button" disabled={shareBusy||Boolean(busy)} className="blind-share-action" onClick={openSharing}>{sharingOpen?"Close access": "Manage access"}</button>}
            </div>
            {sharingOpen&&detail.session.can_manage_sharing&&<div className="blind-share-panel">
              {shareError&&<p className="blind-alert error" role="alert">{shareError}</p>}
              {shareBusy&&!sharing&&<p role="status">Loading sharing access…</p>}
              {sharing&&<>
                <div className="blind-share-heading"><h4>People with access</h4><span>{shareCount?"Owner + "+shareCount+" shared":"Only you"}</span></div>
                <div className="blind-share-person"><div><strong>{user?.full_name||user?.username||"You"}</strong><small>Owner · Full control</small></div><span className="blind-chip">You</span></div>
                {(sharing.shared_with||[]).map(person=><div className="blind-share-person" key={person.user_id}>
                  <div><strong>{person.name}</strong><small>{person.role||"User"} · {person.currently_eligible?"Granted "+dateLabel(person.granted_at):"Not currently eligible"}</small></div>
                  <button className="blind-revoke" type="button" disabled={shareBusy} onClick={()=>revokeAccess(person)}>Remove</button>
                </div>)}
                <div className="blind-share-grant">
                  <label htmlFor="blind-share-search">Find an authorized user</label>
                  <input id="blind-share-search" type="search" placeholder="Search name or role" value={shareSearch} disabled={shareBusy} onChange={e=>{setShareSearch(e.target.value);setRecipient("");}}/>
                  <label htmlFor="blind-share-recipient" className="blind-share-recipient-label">Choose a person</label>
                  <div className="blind-share-select"><select id="blind-share-recipient" value={recipient} disabled={shareBusy||!eligible.length} onChange={e=>setRecipient(e.target.value)}>
                    <option value="">{eligible.length?"Select user…":"No eligible users to add"}</option>{eligible.map(person=><option key={person.user_id} value={person.user_id}>{person.name} ({person.role})</option>)}
                  </select><button type="button" className="blind-share-action" disabled={!recipient||shareBusy} onClick={grantAccess}>{shareBusy?"Updating…":"Grant access"}</button></div>
                  <p>Shared users can view and download this report. Authorized managers and administrators can also approve it. No one else can edit the count or change its access.</p>
                </div>
              </>}
              {!sharing&&!shareBusy&&<button type="button" className="blind-share-action" onClick={()=>{setSharingOpen(false);}}>Close and retry</button>}
            </div>}
          </section>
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
              <div className="blind-download-buttons">{reportFormats.map(([format,label,description])=><button key={format} type="button" disabled={Boolean(busy)||shareBusy} onClick={()=>exportReport(format)}><strong>{busy===format?"Preparing…":label}</strong><small>{description}</small></button>)}</div>
            </div>
            <AnalysisDesk analysis={detail.analysis}/>
          </>}
          <div className="blind-block-title blind-ledger-title"><div><h3>{revealed?"Item reconciliation ledger":"Physical count register"}</h3><p>{revealed?"System comparison, original physical entry, subsequent stock changes and signed cost differences.":"Enter and save the physical quantity. Recorded stock movements after saving update its adjusted count automatically. No system quantity or price is displayed."}</p></div></div>
          <div className="blind-toolbar">
            <label className="blind-search"><span>Find an item</span><input type="search" placeholder="Product, barcode, size or ID…" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
            <label><span>Category</span><select value={category} onChange={e=>{setCategory(e.target.value);setPage(0);}}><option value="all">All categories</option>{categories.map(item=><option key={item} value={item}>{item}</option>)}</select></label>
            <label><span>Status</span><select value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}>{filters.filter(item=>revealed||["all","uncounted","counted"].includes(item.value)).map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            {revealed&&<label><span>Sort by</span><select value={sort} onChange={e=>{setSort(e.target.value);setPage(0);}}><option value="name">Product name</option><option value="impact">Highest cost exposure</option><option value="shortage">Highest shortage cost</option><option value="overage">Highest overage cost</option></select></label>}
          </div>
          <div className="blind-list-info"><span>{visible.length?whole(activePage*PAGE_SIZE+1)+"–"+whole(Math.min((activePage+1)*PAGE_SIZE,visible.length))+" of "+whole(visible.length):"0 matching items"}</span>{revealed&&<span>Difference = adjusted physical − system comparison</span>}</div>
          <div className={"blind-table-wrap "+(revealed?"reconciled":"counting")}>
            <table className="blind-table">
              <thead><tr><th>Spare part</th>{revealed?<><th>System<br/>comparison</th><th>Adjusted<br/>physical</th><th>Unit<br/>difference</th><th>Unit cost<br/>(GHS)</th><th>Cost difference<br/>(GHS)</th><th>System<br/>at submit</th><th>Review status</th></>:<><th>Physical quantity</th><th>Count status</th></>}</tr></thead>
              <tbody>{pageRows.map(row=>{
                const result=reportByProduct.get(String(row.product_id));
                const value=currentValue(row);
                const isCounted=value!=="";
                const editing=Object.prototype.hasOwnProperty.call(draft,String(row.product_id));
                return <tr key={row.product_id} className={revealed?(result?.variance<0?"is-shortage":result?.variance>0?"is-excess":""):isCounted?"is-entered":""}>
                  <td data-label="Spare part"><strong>{row.name}</strong><small>#{row.product_id}{row.barcode?" · "+row.barcode:""}{row.size?" · "+row.size:""}</small><small>{row.category||"Uncategorised"}</small></td>
                  {revealed?<><td data-label="System comparison">{whole(result?.expected)}<small>{result?.movement_basis||"Opening"}</small>{result?.movement_tracked&&result.opening_system!==result.expected&&<small>Opening: {whole(result.opening_system)}</small>}</td>
                    <td data-label="Adjusted physical">{whole(result?.actual)}{result?.movement_tracked&&<small>Entered {whole(result.raw_physical)} · {signed(result.movement_since_save)} after save</small>}</td>
                    <td data-label="Unit difference" className={"blind-value "+tone(result?.variance)}>{signed(result?.variance)}{result?.counted&&result.difference_pct!=null&&<small>{signed(result.difference_pct,percent)}</small>}</td>
                    <td data-label="Unit cost">{money(result?.unit_cost)}</td>
                    <td data-label="Cost difference" className={"blind-value "+tone(result?.net_variance_cost)}>{signed(result?.net_variance_cost,money)}</td>
                    <td data-label="System at submit">{whole(result?.system_at_submit)}{result?.movement_flag&&<small>Movement {signed(result.stock_movement_during_count)}</small>}</td>
                    <td data-label="Review status"><span className={"blind-pill "+(result?.counted?tone(result.variance):"warning")}>{result?.status||"Not Counted"}</span>{result?.risk&&result.risk!=="Balanced"&&result.risk!=="Not Counted"&&<small>{result.risk}</small>}</td>
                  </>:<><td data-label="Physical quantity"><input type="number" inputMode="numeric" pattern="[0-9]*" min="0" max="1000000000" step="1" disabled={Boolean(busy)||!detail.session.can_edit}
                      value={value} placeholder="—" aria-label={"Physical quantity of "+row.name} onChange={e=>changeQuantity(row.product_id,e.target.value)}
                      aria-invalid={!validateQuantity(value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();e.currentTarget.closest("tr")?.nextElementSibling?.querySelector('input[type="number"]')?.focus();}}}/>
                      {!editing&&row.movement_tracked&&Number(row.recorded_movement_since_save||0)!==0&&<div className={"blind-live-quantity "+(row.adjusted_count_negative?"negative":"")}>
                        <strong>Adjusted count: {whole(row.adjusted_counted_qty)}</strong><small>{signed(row.recorded_movement_since_save)} net units after save{row.adjusted_count_negative?" · Recount required":""}</small>
                      </div>}
                      {!editing&&row.movement_baseline_missing&&<small>Earlier count: recount and save to track movements.</small>}
                      {!editing&&isCounted&&(row.movement_baseline_missing||Number(row.recorded_movement_since_save||0)!==0)&&<button type="button" className="blind-recount" disabled={Boolean(busy)||!detail.session.can_edit} onClick={()=>changeQuantity(row.product_id,value)}>Confirm entered quantity as new count</button>}
                      {editing&&isCounted&&<small>Save to set a new movement baseline.</small>}
                    </td>
                    <td data-label="Count status"><span className={"blind-pill "+(isCounted?"positive":"warning")}>{isCounted?"Counted":"Not counted"}</span></td></>}
                </tr>;
              })}</tbody>
            </table>
            {!pageRows.length&&<div className="blind-empty">No items match the selected filters.</div>}
          </div>
          {numPages>1&&<nav className="blind-pagination" aria-label="Item pages"><button type="button" disabled={activePage===0} onClick={()=>setPage(activePage-1)}>← Previous</button><span>Page {activePage+1} of {numPages}</span><button type="button" disabled={activePage+1>=numPages} onClick={()=>setPage(activePage+1)}>Next →</button></nav>}
          {!revealed?<CountActions key={activeId} changesCount={changes.length} busy={busy} canEdit={detail.session.can_edit}
            onSave={saveProgress} onFinish={finishCount}/>
          : <section className="blind-review">
            <div className="blind-block-title"><div><h3>Management approval &amp; audit trail</h3><p>Confirmation records audit evidence only; no inventory quantity is changed.</p></div><span className={"blind-tag "+detail.session.status}>{statusLabel[detail.session.status]}</span></div>
            <dl className="blind-audit-meta"><div><dt>Created by</dt><dd>{detail.session.created_by_name||"Not recorded"}</dd><small>{dateLabel(detail.session.created_at)}</small></div>
              <div><dt>Submitted by</dt><dd>{detail.session.submitted_by_name||"Not recorded"}</dd><small>{dateLabel(detail.session.submitted_at)}</small></div>
              <div><dt>Reviewed by</dt><dd>{detail.session.reviewed_by_name||"Pending"}</dd><small>{detail.session.reviewed_at?dateLabel(detail.session.reviewed_at):"Awaiting approval"}</small></div></dl>
            {detail.session.status==="reviewed"?<div className="blind-reviewed"><strong>{detail.session.review_mode==="self"?"Manager self-approval (not independent)":detail.session.review_mode==="independent"?"Independent approval":"Approval recorded"}</strong><p>{detail.session.review_notes||"No notes recorded."}</p></div>
              :detail.session.can_review?<div className="blind-review-form"><label htmlFor="blind-review-notes">Approval notes</label><textarea id="blind-review-notes" value={reviewNotes} onChange={e=>setReviewNotes(e.target.value)} maxLength={2000} placeholder="Record discrepancies verified, movement evidence checked and next actions." disabled={Boolean(busy)} /><button type="button" disabled={Boolean(busy)||shareBusy||reviewNotes.trim().length<8} onClick={reviewCount}>{busy==="review"?"Recording…":detail.session.review_mode==="self"?"Approve my stock count":"Approve stock count"}</button>{detail.session.review_mode==="self"&&<p className="blind-review-note">You can approve your own count as manager. Your approval will be recorded as self-approval, not independent verification.</p>}</div>
              :<p className="blind-review-note">A manager or eligible administrator must approve the submitted count. You can still download the report while approval is pending.</p>}
          </section>}
        </>}
      </section>
    </section>
  </main>;
}
