import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startRegistration } from "@simplewebauthn/browser";
import { useAuth } from "../context/AuthContext";
import axiosClient from "../api/axiosClient";
import "../styles/staffPasskey.css";

const API="/auth/passwordless/passkeys";
const official=()=>["work.chalin03.com","staff.chalin03.com"].includes(window.location.hostname)&&window.isSecureContext;
const suggestedName=()=>{
 const ua=navigator.userAgent||"";
 if(/iPhone/i.test(ua))return "iPhone";
 if(/iPad/i.test(ua)||(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1))return "iPad";
 if(/Android/i.test(ua))return "Android device";
 if(/Windows/i.test(ua))return "Windows computer";
 if(/Macintosh/i.test(ua))return "Mac";
 return "My device";
};
const onThisPortal=key=>!key.portal||key.portal===window.location.origin;
const formatDate=value=>value?new Date(value).toLocaleDateString(undefined,{year:"numeric",month:"short",day:"numeric"}):"Not yet used";
const explain=err=>err.response?.data?.message||(err.name==="NotAllowedError"?"The device did not complete setup. Check that your passkey provider and screen lock are enabled. On iPhone, try Safari with iCloud Passwords & Keychain enabled.":err.name==="InvalidStateError"?"A matching passkey may already exist. Check your device's passkey manager.":"Passkey setup could not be completed. Try again or use Authenticator.");
export function StaffPasskeyManager({prompt=false,onClose}){
 const {user,logout}=useAuth();
 const [credentials,setCredentials]=useState(null);
 const [code,setCode]=useState("");
 const [label,setLabel]=useState(suggestedName);
 const [operation,setOperation]=useState(null);
 const [registration,setRegistration]=useState(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [supported,setSupported]=useState(false);
 useEffect(()=>{
  let live=true;
  if(!official())return;
  axiosClient.post(API+"/status",{}).then(({data})=>{if(live)setCredentials(data.credentials||[]);}).catch(err=>{if(live&&!prompt)setError(explain(err));});
  if(browserSupportsWebAuthn())platformAuthenticatorIsAvailable().then(platform=>{if(live)setSupported(platform);}).catch(()=>{});
  return()=>{live=false;};
 },[prompt,user?.id]);
 const refresh=async()=>{const {data}=await axiosClient.post(API+"/status",{});setCredentials(data.credentials||[]);};
 const reset=()=>{setOperation(null);setRegistration(null);setCode("");setError("");};
 async function perform(event){
  event.preventDefault();if(busy||!/^\d{6}$/.test(code))return;
  setBusy(true);setError("");setNotice("");
  try{
   if(operation==="add"){
    const {data}=await axiosClient.post(API+"/register/options",{authenticator_code:code});
    setRegistration({grant:data.grant,options:data.options});setOperation("register");
   }else if(operation&&typeof operation==="object"){
    const {data}=await axiosClient.post(API+"/revoke",{id:operation.id,authenticator_code:code});
    setOperation(null);setNotice(data.message);
    if(user?.login_method==="passkey"){await logout();return;}
    await refresh();
   }
  }catch(err){setError(explain(err));}
  finally{setCode("");setBusy(false);}
 }
 async function createOnDevice(){
  if(busy||!registration)return;
  setBusy(true);setError("");setNotice("");
  try{
   // Fresh user gesture: do not await a network request before the native WebAuthn prompt.
   const response=await startRegistration({optionsJSON:registration.options});
   const {data}=await axiosClient.post(API+"/register/verify",{grant:registration.grant,response,label:label.trim()||suggestedName()});
   setNotice(data.synced?"Passkey added. It may sync through your passkey provider.":"Passkey added.");
   setRegistration(null);setOperation(null);await refresh();
  }catch(err){setError(explain(err));setRegistration(null);setOperation("add");}
  finally{setBusy(false);}
 }
 if(prompt&&!supported)return null;
 return <section className="staff-passkey-panel" id="passkeys" aria-label="Passkeys and devices">
  <div className="staff-passkey-kicker">ACCOUNT SECURITY</div>
  <h2>{prompt?"Set up a passkey":"Passkeys & devices"}</h2>
  <p>{prompt?"Sign in with your device security instead of typing a code.":"Manage registered passkeys for both staff portals."}</p>
  {!prompt&&!official()&&<p>Open the official work or staff portal to manage passkeys.</p>}
  {!prompt&&official()&&credentials===null&&!error&&<p role="status">Loading registered passkeys…</p>}
  {!prompt&&credentials&&<div className="staff-passkey-summary"><strong>{credentials.length}</strong><span>active {credentials.length===1?"passkey":"passkeys"}</span></div>}
  {!prompt&&credentials&&credentials.length>0&&<div className="staff-passkey-list">{credentials.map(key=><div key={key.id}>
   <div className="staff-passkey-device"><strong>{key.display_name}</strong><small>{key.portal==="https://staff.chalin03.com"?"Staff portal":key.portal==="https://work.chalin03.com"?"Work portal":"Current portal"}</small>
    <small>{key.device_type==="multiDevice"?"Sync-capable passkey":key.device_type==="singleDevice"?"Single-device credential":"Credential type unavailable"}</small>
    <small>Added {formatDate(key.created_at)} · Last used {formatDate(key.last_used_at)}</small></div>
   <button type="button" className="staff-passkey-remove" disabled={busy} aria-label={"Remove "+key.display_name} onClick={()=>{setOperation(key);setRegistration(null);setCode("");setError("");setNotice("");}}>Remove</button>
  </div>)}</div>}
  {!prompt&&credentials&&credentials.length===0&&<p>No active passkeys registered.</p>}
  {operation==="register"?<div className="staff-passkey-form">
   <p>Continue to your device's secure passkey prompt.</p>
   <button type="button" className="staff-passkey-primary" disabled={busy} onClick={createOnDevice}>{busy?"Waiting for device…":"Create passkey on this device"}</button>
   <button type="button" disabled={busy} onClick={reset}>Cancel</button>
  </div>:operation?<form onSubmit={perform} className="staff-passkey-form">
   {operation==="add"?<label>Device label (optional)<input value={label} onChange={e=>setLabel(e.target.value)} placeholder="e.g. My iPhone" maxLength={80} disabled={busy}/></label>:<p>Remove {operation.display_name}? Existing passkey sessions will end. Your Authenticator remains active.</p>}
   <label>Current Authenticator code<input value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={busy} required/></label>
   <small>Use a fresh six-digit code to confirm this security change.</small>
   <button className="staff-passkey-primary" disabled={busy||code.length!==6} type="submit">{busy?"Confirming…":operation==="add"?"Verify and continue":"Confirm removal"}</button>
   <button type="button" disabled={busy} onClick={reset}>Cancel</button>
  </form>:<div className="staff-passkey-actions">
   {supported&&credentials&&<button type="button" className="staff-passkey-primary" onClick={()=>{setOperation("add");setError("");setNotice("");}}>Add a passkey</button>}
   {!supported&&!prompt&&credentials&&<small>Passkey creation is not available in this browser. You can still remove registered passkeys.</small>}
   {prompt&&<button type="button" onClick={onClose}>{notice?"Done":"Not now"}</button>}
  </div>}
  {!prompt&&<p className="staff-passkey-caption">A synced passkey may be available on several devices. Removing it blocks that credential everywhere in CHALIN03. Device labels are not verified hardware identities.</p>}
  {notice&&<p className="staff-passkey-success" role="status">{notice}</p>}
  {error&&<p className="staff-passkey-error" role="alert">{error}</p>}
 </section>;
}
export function StaffPasskeyPrompt(){
 const {isLoggedIn,user,loading}=useAuth();
 const [offer,setOffer]=useState(null);
 const accountId=user?.id;
 const eligible=!loading&&isLoggedIn&&accountId&&user?.login_method==="authenticator";
 useEffect(()=>{
  if(!eligible||!official()||!browserSupportsWebAuthn()||window.location.pathname==="/account-security"||window.location.pathname==="/login")return;
  let live=true;
  const key="chalin03-passkey-offer:"+accountId;
  if(sessionStorage.getItem(key))return;
  Promise.all([platformAuthenticatorIsAvailable(),axiosClient.post(API+"/status",{})]).then(([platform,{data}])=>{
   if(live&&platform&&Array.isArray(data.credentials)&&!data.credentials.some(onThisPortal))setOffer({accountId,key});
  }).catch(()=>{});
  return()=>{live=false;};
 },[eligible,accountId]);
 if(!eligible||offer?.accountId!==accountId)return null;
 const close=()=>{sessionStorage.setItem(offer.key,"dismissed");setOffer(null);};
 return createPortal(<div className="staff-passkey-backdrop"><div className="staff-passkey-modal" role="dialog" aria-modal="true" aria-label="Set up a passkey"><StaffPasskeyManager prompt onClose={close}/><button type="button" className="staff-passkey-dismiss" onClick={close} aria-label="Close passkey setup">×</button></div></div>,document.body);
}
