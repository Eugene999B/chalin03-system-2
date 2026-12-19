import {useCallback,useEffect,useMemo,useState} from "react";
import {Link} from "react-router";
import axiosClient from "../api/axiosClient";
import {useAuth} from "../context/AuthContext";
import "../styles/financeAdministration.css";
const API="/workspace-context/equipment-divisions/finance-staff";
const blank={full_name:"",username:"",phone:"",workspace_role:"credit_officer"};
const human=s=>String(s||"").replaceAll("_"," ");
const status=u=>u.verified?(Number(u.is_active)?"Active":"Disabled"):u.onboarding==="invited"?"Awaiting verification":u.onboarding==="prepared"?"Ready to invite":"Setup required";
const base="/equipment-installment-finance";
export default function FinanceStaffAdminPage(){
 const {user}=useAuth(),admin=!!user?.is_original_system_administrator||user?.workspace_role==="finance_admin";
 const [data,setData]=useState(null),[form,setForm]=useState(blank),[query,setQuery]=useState(""),[filter,setFilter]=useState("all"),[view,setView]=useState("directory"),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const load=useCallback(async()=>{try{const r=await axiosClient.get(API);setData(r.data);}catch(e){setError(e.response?.data?.message||"Could not load installment staff.");}},[]);
 useEffect(()=>{if(admin)load();},[admin,load]);
 const staff=useMemo(()=>data?.staff||[],[data]),roles=data?.role_templates||[];
 const filtered=useMemo(()=>staff.filter(u=>[u.full_name,u.username,u.phone,u.workspace_role].join(" ").toLowerCase().includes(query.toLowerCase())&&(filter==="all"||status(u)===filter)),[staff,query,filter]);
 async function run(fn,message){setBusy(true);setError("");setNotice("");try{const result=await fn();setNotice(result.data?.message||message);await load();return true;}catch(e){setError(e.response?.data?.message||"Request failed. Refresh before retrying.");return false;}finally{setBusy(false);}}
 return <main className="finance-admin-shell">
 <header className="finance-admin-hero"><div><p>CHALIN 03 · INSTALLMENT FINANCE</p><h1>Staff accounts & access</h1><span>Manage the Finance team, secure onboarding and account permissions in one place.</span></div>{admin&&<button className="fa-gold" onClick={()=>setView("create")}>+ Create staff account</button>}</header>
 <nav className="fa-nav"><button className={view==="directory"?"selected":""} onClick={()=>setView("directory")}>Staff directory</button>{admin&&<button className={view==="create"?"selected":""} onClick={()=>setView("create")}>New account</button>}<Link to={base+"/workforce-records"}>Workforce records</Link><Link to={base+"/workers"}>Worker profiles</Link><Link to={base+"/employment-documents"}>Employment documents</Link><Link to={base+"/payroll"}>Payroll</Link></nav>
 {notice&&<div className="fa-feedback" role="status">{notice}</div>}{error&&<div className="fa-feedback error" role="alert">{error}</div>}
 {!admin?<section className="fa-panel"><h2>Staff administration</h2><p>Only the installment administrator or protected system administrator can create and manage login accounts. Existing workforce records remain available under Worker profiles.</p></section>:<>
 <div className="fa-stats">{[["Finance accounts",staff.length],["Active & verified",staff.filter(u=>status(u)==="Active").length],["Needs setup",staff.filter(u=>!u.verified).length],["Disabled",staff.filter(u=>status(u)==="Disabled").length]].map(([label,value])=><article key={label}><span>{label}</span><strong>{data?value:"—"}</strong></article>)}</div>
 {view==="create"?<section className="fa-panel"><div className="fa-section-title"><div><h2>Prepare a secure account</h2><p>Private by default. No temporary password is created or shared.</p></div><button onClick={()=>setView("directory")}>Back to directory</button></div>
 <form className="fa-form" onSubmit={async e=>{e.preventDefault();if(await run(()=>axiosClient.post(API,form),"Account prepared. Select Send setup link to invite the new staff member.")){setForm(blank);setView("directory");}}}>
 <label>Full name<input required maxLength={100} value={form.full_name} onChange={e=>setForm({...form,full_name:e.target.value})}/></label>
 <label>Username<input required minLength={4} pattern="[-a-z0-9_]+" maxLength={50} value={form.username} onChange={e=>setForm({...form,username:e.target.value.toLowerCase().replace(/\s/g,"_")})}/></label>
 <label>Ghana mobile number<input required type="tel" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} placeholder="024 000 0000"/></label>
 <label>Installment role<select value={form.workspace_role} onChange={e=>setForm({...form,workspace_role:e.target.value})}>{roles.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select></label>
 <div className="fa-wide fa-policy"><strong>{roles.find(r=>r.code===form.workspace_role)?.label||"Finance access"}</strong><p>{roles.find(r=>r.code===form.workspace_role)?.description}</p><p>Spare Parts, Hire and other businesses are not granted. The recipient must verify their phone and set up Authenticator before activation.</p></div>
 <button disabled={busy||!roles.length} className="fa-primary">{busy?"Preparing…":"Prepare account"}</button></form></section>:
 <section className="fa-panel"><div className="fa-section-title"><div><h2>Installment staff directory</h2><p>Accounts assigned exclusively to installment finance.</p></div><button disabled={busy} onClick={load}>Refresh</button></div>
 <div className="fa-filters"><input aria-label="Search staff" placeholder="Search name, username or number" value={query} onChange={e=>setQuery(e.target.value)}/><select aria-label="Account status" value={filter} onChange={e=>setFilter(e.target.value)}>{["all","Active","Ready to invite","Awaiting verification","Setup required","Disabled"].map(s=><option key={s} value={s}>{s==="all"?"All account states":s}</option>)}</select></div>
 <div className="fa-staff-grid">{filtered.map(u=><article key={u.id} className="fa-person"><div className="fa-person-head"><span className="fa-avatar">{u.full_name.split(" ").slice(0,2).map(p=>p[0]).join("").toUpperCase()}</span><div><h3>{u.full_name}</h3><small>@{u.username}</small></div><span className={"fa-pill "+(status(u)==="Active"?"green":"")}>{status(u)}</span></div><dl><div><dt>Role</dt><dd>{roles.find(r=>r.code===u.workspace_role)?.label||human(u.workspace_role)}</dd></div><div><dt>Phone</dt><dd>{u.phone||"Not registered"}</dd></div><div><dt>Workspace</dt><dd>Installment only</dd></div></dl>
 {u.can_manage&&<div className="fa-actions">{!u.verified&&<button className="fa-primary" disabled={busy} onClick={()=>{if(window.confirm("Send a private setup link and instructions by SMS to "+u.full_name+"?"))run(()=>axiosClient.post(API+"/"+u.id+"/invite"),"Invitation submitted.");}}>{u.onboarding==="invited"?"Resend setup link":"Send setup link"}</button>}
 {u.verified&&<button disabled={busy} onClick={()=>{if(window.confirm((Number(u.is_active)?"Disable ":"Enable ")+u.full_name+"?"))run(()=>axiosClient.patch(API+"/"+u.id,{is_active:!Number(u.is_active)}),"Access updated.");}}>{Number(u.is_active)?"Disable access":"Enable access"}</button>}
 {!u.verified&&u.onboarding==="invited"&&<button disabled={busy} onClick={()=>run(()=>axiosClient.patch(API+"/"+u.id,{is_active:false}),"Invitation revoked.")}>Revoke link</button>}
 <label className="fa-role-edit">Change role<select disabled={busy} value={u.workspace_role} onChange={e=>{const role=e.target.value;if(window.confirm("Change this role and revoke existing sessions?"))run(()=>axiosClient.patch(API+"/"+u.id,{workspace_role:role}),"Role updated.");}}>{roles.map(r=><option key={r.code} value={r.code}>{r.label}</option>)}</select></label></div>}
 </article>)}</div>{!filtered.length&&<p className="fa-empty">{data?"No matching installment accounts.":"Loading secure directory…"}</p>}</section>}
 <section className="fa-policy"><strong>Secure onboarding</strong><p>Prepare → send private setup link → verify phone → connect Authenticator → activate. Links expire after 24 hours; resending invalidates previous links. No password and no cross-business privileges.</p><p>Only the protected system administrator may assign or change the Installment Administrator role.</p></section></>}
 </main>;
}
