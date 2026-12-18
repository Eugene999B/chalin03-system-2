import {useCallback,useEffect,useMemo,useState} from "react";
import {Link} from "react-router";
import axiosClient from "../api/axiosClient";
import {useAuth} from "../context/AuthContext";
import TeamSmsCentre from "../components/TeamSmsCentre";
import FinanceReminderControls from "../components/FinanceReminderControls";
import FinanceSmsCampaign from "../components/FinanceSmsCampaign";
import "../styles/financeAdministration.css";
const BASE="/equipment-catalogue/sales",API=BASE+"/phase6";
const human=s=>String(s||"not recorded").replaceAll("_"," ");
const date=s=>s?new Date(s).toLocaleString("en-GH",{timeZone:"Africa/Accra"}):"—";
const csv=s=>'"'+String(s??"").replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"';
export default function FinanceSmsCentrePage(){
 const {effectivePermissions=[]}=useAuth(),canManage=effectivePermissions.includes("fleet.assets.manage");
 const [view,setView]=useState("history"),[data,setData]=useState(null),[query,setQuery]=useState(""),[type,setType]=useState("all"),[state,setState]=useState("all"),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const load=useCallback(async()=>{try{const r=await axiosClient.get(API+"/messages",{params:{limit:500}});setData(r.data.history);}catch(e){setError(e.response?.data?.message||"Failed to load message history.");}},[]);
 useEffect(()=>{load();},[load]);
 const rows=useMemo(()=>[...(data?.customer_payment_receipts||[]).map(r=>({...r,category:"Customer receipt"})),...(data?.boss_payment_alerts||[]).map(r=>({...r,category:"Boss alert"})),...(data?.reminders||[]).map(r=>({...r,category:"Reminder"}))].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at)),[data]);
 const visible=rows.filter(r=>(type==="all"||r.category===type)&&(state==="all"||r.delivery_status===state)&&[r.customer_name,r.agreement_number,r.receipt_number,r.recipient_phone,r.message_preview].join(" ").toLowerCase().includes(query.toLowerCase()));
 async function action(path,payload){setBusy(true);setError("");setNotice("");try{const r=await axiosClient.post(path,payload||{});setNotice(r.data.message||"Request completed. Check delivery history.");await load();}catch(e){setError(e.response?.data?.message||"SMS request failed. Check history before retrying.");}finally{setBusy(false);}}
 function download(){const data=[["Created (Ghana)","Category","Type","Customer","Agreement","Receipt","Recipient","Status","Message","Delivery note"],...visible.map(r=>[date(r.created_at),r.category,r.message_type,r.customer_name,r.agreement_number,r.receipt_number,r.recipient_phone,r.delivery_status,r.message_preview,r.last_error])].map(r=>r.map(csv).join(",")).join("\r\n");const url=URL.createObjectURL(new Blob(["\uFEFF"+data],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="installment-sms-history.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <main className="finance-admin-shell">
 <header className="finance-admin-hero"><div><p>CHALIN 03 · INSTALLMENT FINANCE</p><h1>SMS Centre</h1><span>Customer receipts, payment alerts, reminders and direct communications.</span></div><Link className="fa-gold" to="/equipment-installment-finance/reports">Portfolio & reports</Link></header>
 <nav className="fa-nav">{[["history","Payment & reminder history"],...(canManage?[["compose","Compose & send"],["reminders","Reminder automation"],["campaign","Finance campaigns"]]:[])].map(([key,label])=><button key={key} className={view===key?"selected":""} onClick={()=>setView(key)}>{label}</button>)}</nav>
 {error&&<div className="fa-feedback error" role="alert">{error}</div>}{notice&&<div className="fa-feedback" role="status">{notice}</div>}
 <div className="fa-stats">{[["Receipts",rows.filter(r=>r.category==="Customer receipt").length],["Boss alerts",rows.filter(r=>r.category==="Boss alert").length],["Delivered",rows.filter(r=>r.delivery_status==="delivered").length],["Needs attention",rows.filter(r=>["failed","skipped","delivery_unknown","pending"].includes(r.delivery_status)).length]].map(([l,v])=><article key={l}><span>{l}</span><strong>{data?v:"—"}</strong></article>)}</div>
 <div className="fa-policy"><strong>Automatic boss payment notification</strong><p>Every newly committed installment payment, opening deposit and Ready Cash payment triggers a boss SMS. Payment stays recorded even if SMS fails. Accepted means submitted to the provider; only delivered confirms provider-reported delivery.</p></div>
 {view==="compose"&&canManage&&<TeamSmsCentre scope="finance" canManage/>}
 {view==="reminders"&&canManage&&<FinanceReminderControls canManage/>}
 {view==="campaign"&&canManage&&<FinanceSmsCampaign canManage/>}
 {view==="history"&&<section className="fa-panel"><div className="fa-section-title"><div><h2>Transaction SMS history</h2><p>Latest 500 entries per category. Refresh to see provider delivery updates.</p></div><div className="fa-actions"><button onClick={load} disabled={busy}>Refresh</button><button onClick={download} disabled={!visible.length}>Export CSV</button>{canManage&&<button className="fa-primary" disabled={busy} onClick={()=>{if(window.confirm("Synchronize eligible customer payment receipt SMS?"))action(API+"/messages/sync",{limit:100});}}>Sync receipts</button>}</div></div>
 <div className="fa-filters"><input aria-label="Search messages" placeholder="Search customer, receipt, agreement, phone…" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Message type" value={type} onChange={e=>setType(e.target.value)}>{["all","Customer receipt","Boss alert","Reminder"].map(s=><option key={s} value={s}>{s==="all"?"All categories":s}</option>)}</select><select aria-label="Delivery status" value={state} onChange={e=>setState(e.target.value)}>{["all",...new Set(rows.map(r=>r.delivery_status).filter(Boolean))].map(s=><option key={s} value={s}>{s==="all"?"All delivery states":human(s)}</option>)}</select></div>
 <div className="fa-message-list">{visible.map(r=><article key={r.category+":"+r.message_type+":"+r.id}><div className="fa-message-head"><div><strong>{r.category} · {human(r.message_type)}</strong><small>{date(r.created_at)}</small></div><span className={"fa-pill "+(r.delivery_status==="delivered"?"green":r.delivery_status==="failed"?"red":"")}>{human(r.delivery_status)}</span></div><p>{r.customer_name||"Management"} · {r.receipt_number||r.agreement_number||"Notification"}</p><p className="fa-message-preview">{r.message_preview||"No preview recorded"}</p><small>{r.recipient_phone||"No registered phone"}{r.last_error?" · "+r.last_error:""}</small>{canManage&&r.payment_id&&["failed","skipped"].includes(r.delivery_status)&&["Customer receipt","Boss alert"].includes(r.category)&&<button disabled={busy} onClick={()=>{if(window.confirm("Retry this failed SMS for the existing payment? No financial record will change."))action(r.category==="Boss alert"?API+"/payments/"+r.payment_id+"/retry-boss-alert":API+"/payments/"+r.payment_id+"/send-receipt");}}>Retry failed SMS</button>}</article>)}</div>{!visible.length&&<p className="fa-empty">{data?"No messages match your filters.":"Loading message history…"}</p>}
 </section>}
 </main>;
}
