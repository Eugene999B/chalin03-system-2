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
 const [campaigns,setCampaigns]=useState([]),[campaignError,setCampaignError]=useState(""),[campaignRefresh,setCampaignRefresh]=useState(0),[campaignLive,setCampaignLive]=useState(null);
 useEffect(()=>{
  let active=true;setDirectory(null);setStep(1);setMode(target==="manual"?"manual":"selected");setSubmissionStarted(false);setIds([]);setManualPhone("");setCategory("all");setPreview(null);setConfirmation("");setEligible(false);setError("");setOutcome(null);setNotice("");batchRef.current=null;
  if(canManage)axiosClient.get(api+"/recipients",{params:{target}}).then(a=>{if(active)setDirectory(a.data);}).catch(e=>{if(active)setError(err(e));});
  return()=>{active=false;batchRef.current=null;};
 },[api,target,contextKey,canManage]);
 useEffect(()=>{let active=true;setHistory([]);if(canManage)axiosClient.get(api+"/history").then(r=>{if(active)setHistory(r.data.messages||[]);}).catch(e=>{if(active)setError(err(e));});return()=>{active=false;};},[api,contextKey,canManage]);
 useEffect(()=>{
  if(!canManage||view!=="campaigns")return;
  let active=true,timer;
  async function poll(){
   try{const {data}=await axiosClient.get(api+"/campaigns");if(active){setCampaigns(data.campaigns||[]);setCampaignLive(data.live_sending);setCampaignError("");}}
   catch(e){if(active)setCampaignError(err(e));}
   finally{if(active)timer=setTimeout(poll,8000);}
  }
  poll();return()=>{active=false;clearTimeout(timer);};
 },[api,contextKey,canManage,view,campaignRefresh]);
 useEffect(()=>{setCampaigns([]);setCampaignError("");setCampaignLive(null);},[api,contextKey]);
 async function refreshHistory(){setHistoryBusy(true);try{const r=await axiosClient.get(api+"/history");setHistory(r.data.messages||[]);}catch(e){setError(err(e));}finally{setHistoryBusy(false);}}
 const rows=useMemo(()=>directory?.recipients||[],[directory]);
 const categories=useMemo(()=>[...new Set(rows.map(r=>r.category).filter(Boolean))],[rows]);
 const visible=useMemo(()=>rows.filter(r=>(category==="all"||r.category===category)&&[r.name,r.masked_phone,r.category].join(" ").toLowerCase().includes(query.toLowerCase())),[rows,query,category]);
 function resetPreview(){setPreview(null);setConfirmation("");setEligible(false);setSubmissionStarted(false);batchRef.current=null;}
 function changeSelection(next){setIds(next);setMode("selected");resetPreview();}
 function selectAll(){setIds([]);setMode("all");resetPreview();}
 async function prepare(){
  if(busy)return;setBusy(true);setError("");setNotice("");setOutcome(null);
  try{
   const payload={target,mode,ids,message,...(target==="manual"?{phone:manualPhone}:{})};
   const {data}=await axiosClient.post(api+"/preview",payload);
   if(!data.fingerprint||!data.count)throw Error("Incomplete recipient review.");
   batchRef.current={id:crypto.randomUUID(),payload,fingerprint:data.fingerprint,count:data.count};
   setPreview(data);setStep(3);
  }catch(e){setError(err(e));}finally{setBusy(false);}
 }
 function showQueued(campaign,already=false){
  setCampaigns(previous=>[campaign,...previous.filter(c=>c.id!==campaign.id)]);
  setNotice(already?"This campaign is already recorded. Check the progress below.":"Campaign queued for "+campaign.total+" recipients. You may leave this page; processing continues in the background.");
  resetPreview();setStep(1);setView("campaigns");setCampaignRefresh(n=>n+1);
 }
 async function send(){
  if(busy||!preview||!eligible||confirmation!=="SEND MESSAGES"||!batchRef.current)return;
  if(!directory?.background_campaigns){setError("Refresh this page after the backend update to use background sending.");return;}
  const plan=batchRef.current;
  setBusy(true);setSubmissionStarted(true);setError("");setNotice("");
  try{
   const {data}=await axiosClient.post(api+"/campaigns",{...plan.payload,fingerprint:plan.fingerprint,batch_id:plan.id,confirmation,contact_eligible:eligible},{timeout:60000});
   if(data.status!=="queued"||!data.campaign?.id)throw Error("Queue confirmation not verified.");
   if(batchRef.current===plan)showQueued(data.campaign,data.already_queued);
  }catch(e){
   // A lost response does not imply a failed campaign. Look up the same ID;
   // a deliberate retry uses that ID, never a fresh submission.
   try{
    const {data}=await axiosClient.get(api+"/campaigns/"+plan.id);
    if(data.campaign&&batchRef.current===plan){showQueued(data.campaign,true);return;}
   }catch{/* retain the same review and submission ID */}
   if(batchRef.current===plan)setError(err(e)+" Check Campaign progress before retrying. Retrying this review uses the same submission ID.");
  }finally{setBusy(false);}
 }
 if(!canManage)return null;
 const manualValid=/^(?:0|\+?233|00233)?[25]\d{8}$/.test(manualPhone.replace(/[\s()-]/g,""));
 const count=target==="manual"?(manualValid?1:0):mode==="all"?rows.length:ids.length;
 const ready=!!directory&&count>0&&!(mode==="all"&&directory.truncated);
 return <section className="team-sms-centre">
  <header className="team-sms-hero"><div><small>CHALIN03 · COMMUNICATIONS</small><h2>Staff &amp; Customer SMS Centre</h2><p>Verified audiences · message preview · delivery tracking</p></div><span>{directory?.live_sending?"Provider configured":directory?"Sending unavailable":"Checking provider…"}</span></header>
  <nav className="team-sms-nav" aria-label="SMS campaign views"><button type="button" aria-pressed={view==="compose"} disabled={busy} onClick={()=>setView("compose")}>Compose SMS</button><button type="button" aria-pressed={view==="campaigns"} disabled={busy} onClick={()=>{setView("campaigns");setCampaignRefresh(n=>n+1);}}>Campaign progress</button><button type="button" aria-pressed={view==="history"} disabled={busy} onClick={()=>{if(onOpenFullHistory&&!submissionStarted){onOpenFullHistory();return;}setView("history");refreshHistory();}}>Delivery history</button></nav>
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
    <p className="team-sms-caption">Large selections are reviewed together and processed in the background. You can close this page once the campaign is queued. Staff are scoped to the selected workspace, including the verified company owner.</p></>}
   <button type="button" className="team-sms-primary team-sms-wide" disabled={busy||!ready} onClick={()=>setStep(2)}>Continue to message →</button>
   </div>
   <div className="team-sms-panel" hidden={step===1}><div hidden={step===3}><div className="team-sms-heading"><h3>2 · Compose message</h3><button type="button" disabled={busy} onClick={()=>setStep(1)}>Edit recipients</button></div><p className="team-sms-caption">{count} recipients selected</p><label>Template<select value="" disabled={busy} onChange={e=>{setMessage(e.target.value);resetPreview();}}><option value="">Choose a starting template</option>{templates.map(([label,value])=><option key={label} value={value}>{label}</option>)}</select></label>
   <label>SMS content<textarea rows={6} maxLength={480} value={message} disabled={busy} onChange={e=>{setMessage(e.target.value);resetPreview();}}/></label><small>{message.length}/480 characters. Do not include passwords, PINs or authenticator codes.</small>
   <button type="button" className="team-sms-primary team-sms-wide" disabled={busy||!message.trim()||!ready} onClick={prepare}>{busy?"Preparing…":"Review message →"}</button></div>
   {step===3&&preview&&<div className="team-sms-confirm"><div className="team-sms-heading"><h3>3 · Review and send</h3><button type="button" disabled={busy||submissionStarted} onClick={()=>{resetPreview();setStep(2);}}>Edit message</button></div><p>{preview.count} unique recipients · {preview.segments_per_recipient} segment(s) each · estimated {preview.estimated_credits} credits.</p><p className="team-sms-caption">After confirmation, the entire reviewed campaign will be queued. You can leave this page once the campaign is recorded.</p><p className="team-sms-message-preview">{message}</p><details><summary>Review recipients ({preview.count})</summary><div className="team-sms-review-list">{preview.recipients.map(r=><div key={r.id}>{r.name} · {r.masked_phone}</div>)}</div></details>{!directory?.live_sending&&<p role="alert">Live sending is unavailable. The provider must be enabled first.</p>}<label className="team-sms-check"><input type="checkbox" checked={eligible} disabled={busy} onChange={e=>setEligible(e.target.checked)}/>I confirm these recipients are eligible to receive this message.</label><label>Type SEND MESSAGES<input value={confirmation} disabled={busy} onChange={e=>setConfirmation(e.target.value)}/></label><button type="button" className="team-sms-primary" disabled={busy||!directory?.live_sending||!eligible||confirmation!=="SEND MESSAGES"} onClick={send}>{busy?"Recording campaign…":submissionStarted?"Check / retry same campaign":"Send "+preview.count+" in background"}</button>{submissionStarted&&!busy&&<button type="button" onClick={()=>{if(window.confirm("Check Campaign progress first. Leave the review only if you will not submit the same message again by mistake.")){resetPreview();setStep(1);}}}>Leave this review</button>}</div>}
   </div>
  </div>
  <div className="team-sms-panel" hidden={view!=="campaigns"}>
   <div className="team-sms-heading"><h3>Campaign progress</h3><button type="button" onClick={()=>setCampaignRefresh(n=>n+1)}>Refresh</button></div>
   <p className="team-sms-caption">Updates automatically. Queued messages continue on the server; provider acceptance is not proof of delivery.</p>
   {campaignLive===false&&<p role="alert">SMS provider is unavailable. Unsubmitted messages remain queued until it is enabled again.</p>}
   {campaignError&&<p role="alert" className="team-sms-error">{campaignError}</p>}
   <div className="team-sms-history">{campaigns.map(c=>{
    const remaining=(Number(c.queued)||0)+(Number(c.processing)||0),total=Number(c.total)||0;
    return <article key={c.id}><strong>{remaining?"Processing":"Submission complete"} · {total} recipients</strong><small>{c.created_at?new Date(c.created_at).toLocaleString():"Just queued"} · {c.id.slice(0,8)}</small><p>{c.message}</p>
     <progress value={Math.max(0,total-remaining)} max={Math.max(1,total)} aria-label="Recipient submission progress"/>
     <div className="team-sms-metrics"><div><small>Queued</small><strong>{c.queued}</strong></div><div><small>Processing</small><strong>{c.processing}</strong></div><div><small>Accepted</small><strong>{c.accepted}</strong></div><div><small>Delivered</small><strong>{c.delivered}</strong></div><div><small>Failed</small><strong>{c.failed}</strong></div><div><small>Unverified</small><strong>{c.unknown}</strong></div></div>
     {c.last_error&&<small>{c.last_error} {remaining>0?" Unsubmitted recipients remain queued.":""} Do not resend uncertain messages.</small>}
    </article>;
   })}{!campaigns.length&&!campaignError&&<p>No recent background campaigns in this workspace.</p>}</div>
  </div>
  <div className="team-sms-panel" hidden={view!=="history"}><div className="team-sms-heading"><h3>Delivery history</h3><button type="button" disabled={busy||historyBusy} onClick={refreshHistory}>{historyBusy?"Refreshing…":"Refresh"}</button></div>{outcome&&<div className="team-sms-outcome" role="status"><h4>Latest submission</h4>{Object.entries(outcome.counts||{}).map(([k,v])=><p key={k}>{k.replaceAll("_"," ")}: <strong>{v}</strong></p>)}{outcome.results?.map(r=><p key={r.log_id||r.id}>{r.name} · {r.masked_phone} · {r.status.replaceAll("_"," ")}{r.status_reason?" — "+r.status_reason:""}</p>)}</div>}<p className="team-sms-caption">Accepted does not mean delivered. Pending or unknown messages must be checked before resending.</p><div className="team-sms-history">{history.map(r=><article key={r.id}><strong>{r.recipient_phone} · {r.status.replaceAll("_"," ")}</strong><small>{new Date(r.created_at).toLocaleString()}</small><p>{r.message}</p><small>{r.status_reason}</small></article>)}{!history.length&&<p>No campaign history in this workspace.</p>}</div></div>
 </section>;
}
