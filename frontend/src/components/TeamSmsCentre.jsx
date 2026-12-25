import {useEffect,useState,useMemo,useRef} from "react";
import axiosClient from "../api/axiosClient";
import "../styles/teamSmsCentre.css";
const templates=[
 ["Staff notice","CHALIN03: Please take note of the following management announcement: "],
 ["Meeting","CHALIN03: Staff meeting reminder. Please attend at the agreed time and location. Thank you."],
 ["Customer follow-up","CHALIN03: Thank you for doing business with us. Please contact our office for assistance with your account."],
 ["Payment reminder","CHALIN03: Kindly review your payment schedule and contact our office if you need assistance. Thank you."]
];
const err=(e)=>e.response?.data?.message||"Request could not be verified. Check history before retrying.";
export default function TeamSmsCentre({scope="spare-parts",contextKey,canManage=true,onOpenFullHistory}){
 const api="/team-sms/"+scope;
 const [target,setTarget]=useState("staff"),[directory,setDirectory]=useState(null),[mode,setMode]=useState("selected"),[ids,setIds]=useState([]),[query,setQuery]=useState(""),[category,setCategory]=useState("all"),[message,setMessage]=useState(""),[preview,setPreview]=useState(null),[history,setHistory]=useState([]),[confirmation,setConfirmation]=useState(""),[eligible,setEligible]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[outcome,setOutcome]=useState(null);
 const [step,setStep]=useState(1),[view,setView]=useState("compose"),[historyBusy,setHistoryBusy]=useState(false);
 const [manualPhone,setManualPhone]=useState("");
 const [submissionStarted,setSubmissionStarted]=useState(false);
 const batchRef=useRef(null);
 useEffect(()=>{
  let active=true;setDirectory(null);setStep(1);setMode(target==="manual"?"manual":"selected");setSubmissionStarted(false);setIds([]);setManualPhone("");setCategory("all");setPreview(null);setConfirmation("");setEligible(false);setError("");setOutcome(null);setNotice("");batchRef.current=null;
  if(canManage)axiosClient.get(api+"/recipients",{params:{target}}).then(a=>{if(active)setDirectory(a.data);}).catch(e=>{if(active)setError(err(e));});
  return()=>{active=false;batchRef.current=null;};
 },[api,target,contextKey,canManage]);
 useEffect(()=>{let active=true;setHistory([]);if(canManage)axiosClient.get(api+"/history").then(r=>{if(active)setHistory(r.data.messages||[]);}).catch(e=>{if(active)setError(err(e));});return()=>{active=false;};},[api,contextKey,canManage]);
 async function refreshHistory(){setHistoryBusy(true);try{const r=await axiosClient.get(api+"/history");setHistory(r.data.messages||[]);}catch(e){setError(err(e));}finally{setHistoryBusy(false);}}
 const rows=useMemo(()=>directory?.recipients||[],[directory]);
 const categories=useMemo(()=>[...new Set(rows.map(r=>r.category).filter(Boolean))],[rows]);
 const visible=useMemo(()=>rows.filter(r=>(category==="all"||r.category===category)&&[r.name,r.masked_phone,r.category].join(" ").toLowerCase().includes(query.toLowerCase())),[rows,query,category]);
 function resetPreview(){setPreview(null);setConfirmation("");setEligible(false);setSubmissionStarted(false);batchRef.current=null;}
 function changeSelection(next){setIds(next);setMode("selected");resetPreview();}
 function selectAll(){setIds([]);setMode("all");resetPreview();}
 async function prepare(){
  if(busy)return;setBusy(true);setError("");setNotice("");setOutcome(null);
  try{const payload={target,mode,ids,message,...(target==="manual"?{phone:manualPhone}:{})};const {data}=await axiosClient.post(api+"/preview",payload);const plan=data.campaign_batches;
   // An older server supports a single reviewed batch; never silently truncate.
   const batches=Array.isArray(plan)&&plan.length?plan: [{ids:data.recipients.map(r=>r.id),count:data.count,fingerprint:data.fingerprint}];
   if(batches.reduce((n,b)=>n+b.count,0)!==data.count)throw Error("Incomplete recipient review.");
   batchRef.current={batches:batches.map(b=>({...b,batch_id:crypto.randomUUID()})),next:0,counts:{},results:[]};
   setPreview(data);setStep(3);}
  catch(e){setError(err(e));}finally{setBusy(false);}
 }
 async function send(){
  if(busy||!preview||!eligible||confirmation!=="SEND MESSAGES"||!batchRef.current)return;
  const plan=batchRef.current;
  setBusy(true);setSubmissionStarted(true);setError("");setNotice("");
  try{
   // Each batch uses the exact recipient IDs and fingerprint returned by review.
   // On failure, stop; a manual resume keeps the same idempotency identifiers.
   while(plan.next<plan.batches.length&&batchRef.current===plan){
    const batch=plan.batches[plan.next];
    setNotice("Submitting batch "+(plan.next+1)+" of "+plan.batches.length+"…");
    const {data}=await axiosClient.post(api+"/send",{target,mode:target==="manual"?"manual":"selected",ids:batch.ids,message,...(target==="manual"?{phone:manualPhone}:{}),fingerprint:batch.fingerprint,batch_id:batch.batch_id,confirmation,contact_eligible:eligible},{timeout:90000});
    if(data.status!=="processed"||!Array.isArray(data.results)||data.results.length!==batch.count)throw Error("Submission result not verified.");
    for(const [status,n] of Object.entries(data.counts||{}))plan.counts[status]=(plan.counts[status]||0)+n;
    plan.results.push(...data.results);plan.next++;
   }
   if(batchRef.current!==plan)return;
   setOutcome({counts:plan.counts,results:plan.results});setNotice("Processed "+plan.results.length+" recipients in "+plan.batches.length+" batch(es). Check delivery history for confirmed outcomes.");
   resetPreview();setStep(1);if(onOpenFullHistory)onOpenFullHistory();else setView("history");
   const h=await axiosClient.get(api+"/history");setHistory(h.data.messages||[]);
  }catch(e){
   if(batchRef.current===plan){
    setError("Stopped after "+plan.next+" of "+plan.batches.length+" batches. "+err(e)+" Check delivery history before resuming; the existing submission IDs are retained.");
    setOutcome({counts:plan.counts,results:plan.results});setNotice("");
    try{const h=await axiosClient.get(api+"/history");setHistory(h.data.messages||[]);}catch{/* retain last known history */}
   }else setError(err(e));
  }
  finally{setBusy(false);}
 }
 if(!canManage)return null;
 const manualValid=/^(?:0|\+?233|00233)?[25]\d{8}$/.test(manualPhone.replace(/[\s()-]/g,""));
 const count=target==="manual"?(manualValid?1:0):mode==="all"?rows.length:ids.length;
 const ready=!!directory&&count>0&&!(mode==="all"&&directory.truncated);
 return <section className="team-sms-centre">
  <header className="team-sms-hero"><div><small>CHALIN03 · COMMUNICATIONS</small><h2>Staff &amp; Customer SMS Centre</h2><p>Verified audiences · message preview · delivery tracking</p></div><span>{directory?.live_sending?"Provider configured":directory?"Sending unavailable":"Checking provider…"}</span></header>
  <nav className="team-sms-nav" aria-label="SMS campaign views"><button type="button" aria-pressed={view==="compose"} disabled={busy} onClick={()=>setView("compose")}>Compose SMS</button><button type="button" aria-pressed={view==="history"} disabled={busy} onClick={()=>{if(onOpenFullHistory&&!submissionStarted){onOpenFullHistory();return;}setView("history");refreshHistory();}}>Delivery history</button></nav>
  {error&&<p role="alert" className="team-sms-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <div className="team-sms-body" hidden={view!=="compose"}>
   <ol className="team-sms-steps">{["Recipients","Message","Review"].map((label,i)=><li key={label} aria-current={step===i+1?"step":undefined} className={step===i+1?"active":""}><span>{i+1}</span>{label}</li>)}</ol>
   <div className="team-sms-panel" hidden={step!==1}><h3>1 · Choose recipients</h3><div className="team-sms-actions">{["staff","customers","manual"].map(t=><button key={t} type="button" aria-pressed={target===t} disabled={busy} onClick={()=>{if(t!==target){setTarget(t);setMode(t==="manual"?"manual":"selected");setQuery("");}}}>{t==="staff"?"Staff":t==="customers"?"Customers":"Enter phone number"}</button>)}</div>
    {target==="manual"?<div><label>Recipient phone number<input type="tel" inputMode="tel" autoComplete="tel" placeholder="024 123 4567 or +233241234567" maxLength={32} value={manualPhone} disabled={busy} onChange={e=>{setManualPhone(e.target.value);resetPreview();}}/></label><p className="team-sms-caption">Enter a Ghana mobile number, even if the recipient is not saved in the system.</p>{manualPhone&&!manualValid&&<p role="alert">Enter a valid Ghana mobile number.</p>}</div>:<>
    <div className="team-sms-metrics"><div><small>Valid unique numbers</small><strong>{rows.length}</strong></div><div><small>Invalid / duplicate</small><strong>{(directory?.invalid||0)+(directory?.duplicates||0)}</strong></div><div><small>Selected</small><strong>{count}</strong></div></div>
    <div className="team-sms-actions"><button type="button" className="team-sms-primary" aria-pressed={mode==="all"} disabled={busy||!directory||directory.truncated||!rows.length} onClick={selectAll}>Select all {target==="staff"?"staff":"customers"} ({rows.length})</button><button type="button" disabled={busy||!count} onClick={()=>changeSelection([])}>Clear selection</button></div>
    <label>Audience<select value={mode} disabled={busy} onChange={e=>{if(e.target.value==="all")selectAll();else changeSelection(mode==="all"?rows.map(r=>r.id):ids);}}><option value="selected">Choose individual recipients</option><option value="all" disabled={!directory||directory.truncated||!rows.length}>All eligible recipients in this workspace</option></select></label>
    {mode==="all"&&<p role="status"><strong>All {count} eligible {target==="staff"?"staff":"customers"} selected.</strong> Invalid and duplicate numbers are excluded.</p>}
    {directory?.truncated&&<p role="status">The recipient directory is incomplete; refresh or select a verified subset.</p>}
    {mode==="selected"&&<><div className="team-sms-filters"><input aria-label="Search recipients" placeholder="Search name or role" value={query} disabled={busy} onChange={e=>setQuery(e.target.value)}/><select aria-label="Filter recipients" value={category} disabled={busy} onChange={e=>setCategory(e.target.value)}><option value="all">All categories</option>{categories.map(c=><option key={c}>{c}</option>)}</select></div><div className="team-sms-actions"><button type="button" disabled={busy} onClick={()=>changeSelection([...new Set([...ids,...visible.map(r=>r.id)])])}>Select filtered ({visible.length})</button></div>
    <div className="team-sms-recipient-list">{visible.map(r=><label key={r.id}><input type="checkbox" disabled={busy} checked={ids.includes(r.id)} onChange={e=>changeSelection(e.target.checked?[...ids,r.id]:ids.filter(id=>id!==r.id))}/><span><strong>{r.name}</strong><small>{r.category} · {r.masked_phone}</small></span></label>)}{directory&&!visible.length&&<p>No matching valid recipients.</p>}</div></>}
    <p className="team-sms-caption">Larger selections are reviewed together and submitted in smaller verified batches. Staff are scoped to the selected workspace, including the verified company owner.</p></>}
   <button type="button" className="team-sms-primary team-sms-wide" disabled={busy||!ready} onClick={()=>setStep(2)}>Continue to message →</button>
   </div>
   <div className="team-sms-panel" hidden={step===1}><div hidden={step===3}><div className="team-sms-heading"><h3>2 · Compose message</h3><button type="button" disabled={busy} onClick={()=>setStep(1)}>Edit recipients</button></div><p className="team-sms-caption">{count} recipients selected</p><label>Template<select value="" disabled={busy} onChange={e=>{setMessage(e.target.value);resetPreview();}}><option value="">Choose a starting template</option>{templates.map(([label,value])=><option key={label} value={value}>{label}</option>)}</select></label>
   <label>SMS content<textarea rows={6} maxLength={480} value={message} disabled={busy} onChange={e=>{setMessage(e.target.value);resetPreview();}}/></label><small>{message.length}/480 characters. Do not include passwords, PINs or authenticator codes.</small>
   <button type="button" className="team-sms-primary team-sms-wide" disabled={busy||!message.trim()||!ready} onClick={prepare}>{busy?"Preparing…":"Review message →"}</button></div>
   {step===3&&preview&&<div className="team-sms-confirm"><div className="team-sms-heading"><h3>3 · Review and send</h3><button type="button" disabled={busy||submissionStarted} onClick={()=>{resetPreview();setStep(2);}}>Edit message</button></div><p>{preview.count} unique recipients · {preview.segments_per_recipient} segment(s) each · estimated {preview.estimated_credits} credits.</p>{preview.campaign_batches?.length>1&&<p className="team-sms-caption">{preview.campaign_batches.length} verified submission batches. Keep this page open until processing finishes.</p>}<p className="team-sms-message-preview">{message}</p><details><summary>Review recipients ({preview.count})</summary><div className="team-sms-review-list">{preview.recipients.map(r=><div key={r.id}>{r.name} · {r.masked_phone}</div>)}</div></details>{!directory?.live_sending&&<p role="alert">Live sending is unavailable. The provider must be enabled first.</p>}<label className="team-sms-check"><input type="checkbox" checked={eligible} disabled={busy} onChange={e=>setEligible(e.target.checked)}/>I confirm these recipients are eligible to receive this message.</label><label>Type SEND MESSAGES<input value={confirmation} disabled={busy} onChange={e=>setConfirmation(e.target.value)}/></label><button type="button" className="team-sms-primary" disabled={busy||!directory?.live_sending||!eligible||confirmation!=="SEND MESSAGES"} onClick={send}>{busy?"Submitting — do not refresh…":submissionStarted?"Resume reviewed submission":"Send "+preview.count+" message(s)"}</button>{submissionStarted&&!busy&&<button type="button" onClick={()=>{if(window.confirm("Check delivery history first. Abandon this submission only if you will not resend recipients already processed.")){resetPreview();setStep(1);}}}>End submission without resending</button>}</div>}
   </div>
  </div>
  <div className="team-sms-panel" hidden={view!=="history"}><div className="team-sms-heading"><h3>Delivery history</h3><button type="button" disabled={busy||historyBusy} onClick={refreshHistory}>{historyBusy?"Refreshing…":"Refresh"}</button></div>{outcome&&<div className="team-sms-outcome" role="status"><h4>Latest submission</h4>{Object.entries(outcome.counts||{}).map(([k,v])=><p key={k}>{k.replaceAll("_"," ")}: <strong>{v}</strong></p>)}{outcome.results?.map(r=><p key={r.log_id||r.id}>{r.name} · {r.masked_phone} · {r.status.replaceAll("_"," ")}{r.status_reason?" — "+r.status_reason:""}</p>)}</div>}<p className="team-sms-caption">Accepted does not mean delivered. Pending or unknown messages must be checked before resending.</p><div className="team-sms-history">{history.map(r=><article key={r.id}><strong>{r.recipient_phone} · {r.status.replaceAll("_"," ")}</strong><small>{new Date(r.created_at).toLocaleString()}</small><p>{r.message}</p><small>{r.status_reason}</small></article>)}{!history.length&&<p>No campaign history in this workspace.</p>}</div></div>
 </section>;
}
