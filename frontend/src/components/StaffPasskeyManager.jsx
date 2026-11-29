import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startRegistration } from "@simplewebauthn/browser";
import { useAuth } from "../context/AuthContext";
import axiosClient from "../api/axiosClient";
import "../styles/staffPasskey.css";

const API="/auth/passwordless/passkeys";
const official=()=>["work.chalin03.com","staff.chalin03.com"].includes(window.location.hostname)&&window.isSecureContext;
const explain=err=>err.response?.data?.message||(err.name==="NotAllowedError"?"Passkey creation was cancelled or timed out. You can continue using Authenticator.":err.name==="InvalidStateError"?"A matching passkey may already exist. Check your device's passkey manager.":"Passkey setup could not be completed. Try again or keep using Authenticator.");
export function StaffPasskeyManager({prompt=false,onClose}){
 const {user,logout}=useAuth();
 const [credentials,setCredentials]=useState(null);
 const [code,setCode]=useState("");
 const [label,setLabel]=useState("");
 const [operation,setOperation]=useState(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [supported,setSupported]=useState(false);
 useEffect(()=>{
  let live=true;
  if(!official()||!browserSupportsWebAuthn())return;
  Promise.all([platformAuthenticatorIsAvailable(),axiosClient.post(API+"/status",{})]).then(([platform,{data}])=>{if(live){setSupported(platform);setCredentials(data.credentials||[]);}}).catch(err=>{if(live&&!prompt)setError(explain(err));});
  return()=>{live=false;};
 },[prompt,user?.id]);
 const refresh=async()=>{const {data}=await axiosClient.post(API+"/status",{});setCredentials(data.credentials||[]);};
 async function perform(event){
  event.preventDefault();if(busy||!/^\d{6}$/.test(code))return;
  setBusy(true);setError("");setNotice("");
  try{
   if(operation==="add"){
    const {data}=await axiosClient.post(API+"/register/options",{authenticator_code:code});
    const response=await startRegistration({optionsJSON:data.options});
    const {data:result}=await axiosClient.post(API+"/register/verify",{grant:data.grant,response,label:label.trim()||"My device"});
    setNotice(result.synced?"Passkey added. Your provider may sync this key to other devices.":"Passkey added to your account.");
    setOperation(null);await refresh();
   }else if(operation){
    const {data}=await axiosClient.post(API+"/revoke",{id:operation.id,authenticator_code:code});
    setOperation(null);setNotice(data.message);
    if(user?.login_method==="passkey"){await logout();return;}
    await refresh();
   }
  }catch(err){setError(explain(err));}
  finally{setCode("");setBusy(false);}
 }
 if(prompt&&!supported)return null;
 return <section className="staff-passkey-panel" aria-label="Passkeys">
  <div className="staff-passkey-kicker">SIGN-IN OPTIONS</div>
  <h2>{prompt?"Sign in faster next time":"Your passkeys"}</h2>
  <p>Use your phone or computer's built-in security: Face ID, fingerprint, or screen lock. CHALIN03 never receives your face, fingerprint or PIN.</p>
  {!prompt&&credentials&&credentials.length>0&&<div className="staff-passkey-list">{credentials.map(key=><div key={key.id}><div><strong>{key.display_name}</strong><small>{key.device_type==="multiDevice"?"May sync across your devices":"Device-bound credential"}{key.last_used_at?" · Used "+new Date(key.last_used_at).toLocaleDateString():""}</small></div><button type="button" disabled={busy} onClick={()=>{setOperation(key);setCode("");setError("");setNotice("");}}>Remove</button></div>)}</div>}
  {!prompt&&credentials&&credentials.length===0&&<p>No active passkeys registered on this website.</p>}
  {operation?<form onSubmit={perform} className="staff-passkey-form">
   {operation==="add"?<label>Device name<input value={label} onChange={e=>setLabel(e.target.value)} placeholder="e.g. My iPhone" maxLength={80} disabled={busy}/></label>:<p>Remove {operation.display_name}? Existing passkey sessions will end. Your Authenticator remains active.</p>}
   <label>Current Authenticator code<input value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={busy} required/></label>
   <small>Use a fresh code. If you just signed in, wait for the next code in your Authenticator app.</small>
   <button className="staff-passkey-primary" disabled={busy||code.length!==6} type="submit">{busy?"Confirming…":operation==="add"?"Verify and create passkey":"Confirm removal"}</button>
   <button type="button" disabled={busy} onClick={()=>{setOperation(null);setCode("");setError("");}}>Cancel</button>
  </form>:<div className="staff-passkey-actions">
   {supported&&credentials&&<button type="button" className="staff-passkey-primary" onClick={()=>{setOperation("add");setError("");setNotice("");}}>Add a passkey</button>}
   {!supported&&!prompt&&credentials&&<small>This browser does not report a local platform authenticator. Authenticator remains available.</small>}
   {prompt&&<button type="button" onClick={onClose}>{notice?"Done":"Not now"}</button>}
  </div>}
  <p className="staff-passkey-caption">Passkeys are optional. Some providers sync them across devices; a passkey is not proof of one particular physical phone. Never enroll on a shared device. Keep your Authenticator and backup codes.</p>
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
   if(live&&platform&&Array.isArray(data.credentials)&&data.credentials.length===0)setOffer({accountId,key});
  }).catch(()=>{});
  return()=>{live=false;};
 },[eligible,accountId]);
 if(!eligible||offer?.accountId!==accountId)return null;
 const close=()=>{sessionStorage.setItem(offer.key,"dismissed");setOffer(null);};
 return createPortal(<div className="staff-passkey-backdrop"><div className="staff-passkey-modal" role="dialog" aria-modal="true" aria-label="Set up a passkey"><StaffPasskeyManager prompt onClose={close}/><button type="button" className="staff-passkey-dismiss" onClick={close} aria-label="Close passkey setup">×</button></div></div>,document.body);
}
