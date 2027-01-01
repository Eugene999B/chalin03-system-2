import {useCallback,useEffect,useId,useRef,useState} from "react";
import {useLocation} from "react-router";
import {useAuth} from "../context/AuthContext";
import {christmasSeason,claimNewYearWelcome} from "../utils/christmasCarols";
import {useCelebrationPhase} from "../utils/useCelebrationPhase";
import NewYearWelcome from "./NewYearWelcome";
import {CHRISTMAS_RECORDINGS,recordingSource,recordingCredit,christmasCountdown,shuffleChristmasRecordings} from "../utils/christmasRecordings";
import "../styles/christmasExperience.css";

const SNOW=Array.from({length:32},(_,i)=>({left:(i*37.7)%100,delay:-(i*1.83)%17,duration:10+(i%6)*2,size:3+(i%4)*2}));
const soundStorageName="chalin03-christmas-sound";
const soundEvent="chalin03-festive-sound-change";
function soundEnabled(){try{return localStorage.getItem(soundStorageName)!=="off";}catch{return true;}}
function setSoundEnabled(enabled){try{localStorage.setItem(soundStorageName,enabled?"on":"off");}catch{/* storage disabled */}window.dispatchEvent(new CustomEvent(soundEvent,{detail:enabled}));}
const lastTrackStorageName="chalin03-christmas-last-recording";
const seenWelcomeKeys=new Set();
function claimWelcome(scope){
 let storage;
 try{storage=window.sessionStorage;}catch{/* storage may be disabled */}
 return claimNewYearWelcome(scope,storage,seenWelcomeKeys);
}
function lastRecording(){try{return localStorage.getItem(lastTrackStorageName)||"";}catch{return "";}}
function rememberRecording(file){try{localStorage.setItem(lastTrackStorageName,file);}catch{/* storage disabled */}}
function speakGreeting(audio){
 try{if(!window.speechSynthesis||typeof SpeechSynthesisUtterance==="undefined")return;
 const voice=new SpeechSynthesisUtterance("Ho ho ho! Merry Christmas! Welcome to Chalin O Three. May this festive season bring you happiness, success and prosperity!");
 voice.lang="en-GB";voice.rate=.92;voice.pitch=.83;voice.volume=.85;
 audio.volume=.12;const restore=()=>{audio.volume=.45;};
 voice.onend=restore;voice.onerror=restore;
 window.speechSynthesis.speak(voice);
 return window.setTimeout(restore,11000);
 }catch{/* Speech support varies by device. */}
}

export function ChristmasSleigh(){
 return <svg className="chalin-xmas-sleigh" viewBox="0 0 360 120" aria-hidden="true">
  <g fill="#ffe3a1"><circle cx="13" cy="36" r="2"/><circle cx="35" cy="19" r="3"/><circle cx="12" cy="69" r="2"/><circle cx="56" cy="30" r="1.5"/><path d="M334 9l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/></g>
  <g stroke="#f3cf74" strokeWidth="3" fill="none" strokeLinecap="round"><path d="M27 93Q17 110 44 110H142Q161 110 163 98"/><path d="M43 91v17m84-20v20"/><path d="M135 58q52-19 94 8t69-9"/></g>
  <path fill="#c02637" stroke="#f3cf74" strokeWidth="3" d="M27 64h33l12 22h46q18 0 23-20l11-19 5 1-3 32q-5 18-33 18H49Q28 98 27 64z"/>
  <path fill="#7f1726" d="M33 74l17 16h74l14-9-7 13H48z"/>
  <path fill="#bf8c47" d="M47 65q-19-19-9-37 12-13 27 1l12 35z"/>
  <rect x="35" y="43" width="17" height="18" rx="2" fill="#e8b949"/><path d="M43 43v18M35 50h17" stroke="#9b1e31" strokeWidth="3"/>
  <path fill="#b81e30" d="M87 57q-3-24 14-25 18-1 21 26l-1 17H85z"/>
  <path fill="#f5d4af" d="M92 23q3-16 16-15 16 2 16 17l-3 17q-16 11-28-2z"/>
  <path fill="#fff9ee" d="M91 28q-1 9 9 22l11 7 11-10 3-18q-8 7-17 3-7 5-17-4z"/>
  <path fill="#c02637" d="M85 25q4-18 23-21 18 0 24 20l-10 1-7-9-10 8z"/><rect x="85" y="22" width="40" height="7" rx="3" fill="#fff9ee"/><circle cx="132" cy="24" r="5" fill="#fff9ee"/>
  <path stroke="#fff9ee" strokeWidth="5" strokeLinecap="round" d="M104 57l20 2 9-9"/><circle cx="134" cy="49" r="4" fill="#f5d4af"/>
  <g fill="#a46e43" stroke="#a46e43" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
  {[0,70].map((x,i)=><g key={x} transform={`translate(${x} ${i? -7:0})`}><ellipse cx="208" cy="70" rx="24" ry="12" stroke="none"/><path d="M224 69l12-27 9-2-3 20-12 15z" stroke="none"/><ellipse cx="243" cy="39" rx="13" ry="7" stroke="none"/><path d="M234 34l-5-16m9 15 3-17m-11 9-9-5m20 3 9-8" fill="none" strokeWidth="2.5"/><path d="M193 77l-9 17-11 3m27-20 8 17 10 3m4-20 12 12 11-2" fill="none"/><path d="M185 65l-10-9" fill="none"/><circle cx="247" cy="37" r="1.6" fill="#152b28" stroke="none"/><circle cx="255" cy="41" r="3" fill="#da3b44" stroke="none"/><path d="M229 56l12 5" stroke="#e9bc64" strokeWidth="4"/></g>)}
  </g>
 </svg>;
}

function FestiveScene(){
 const hillId=useId();
 return <div className="chalin-grand-scene" aria-hidden="true">
 <div className="chalin-grand-moon"/><div className="chalin-grand-starfield"/>
 <svg className="chalin-grand-village" viewBox="0 0 560 240" preserveAspectRatio="xMidYMid slice">
 <defs><linearGradient id={hillId} x2="0%" y2="100%"><stop stopColor="#e3f1eb"/><stop offset="1" stopColor="#99c0b5"/></linearGradient></defs>
 <path d="M0 182Q95 142 190 181T350 165T560 175V240H0Z" fill="#416d5b"/><path d="M0 199Q120 173 245 211T560 193V240H0Z" fill={`url(#${hillId})`}/>
 {Array.from({length:9},(_,i)=><g key={i} transform={`translate(${i*66-12},${155+(i%3)*9})`}><path d="M0 39 20 8 13 8 27 -17 41 8 34 8 54 39Z" fill={i%2?"#153e36":"#285744"}/><path d="M8 26 20 8 13 8 27 -17 41 8 34 8 45 26 27 20Z" fill="#cde2d8" opacity=".65"/></g>)}
 {[20,92,420,478].map((x,i)=><g key={x} transform={`translate(${x},${176+i%2*10})`}><rect x="0" y="8" width="45" height="35" rx="2" fill={i%2?"#a83a43":"#6a4033"}/><path d="M-6 9 22-13 51 9Z" fill="#f3e9d5"/><rect x="7" y="16" width="10" height="12" rx="1" fill="#ffd16a"/><rect x="27" y="16" width="10" height="12" rx="1" fill="#ffd16a"/><rect x="19" y="29" width="9" height="14" fill="#532c29"/></g>)}
 </svg>
 <div className="chalin-grand-flight"><ChristmasSleigh/></div>
 <div className="chalin-grand-tree"><svg viewBox="0 0 180 236"><path fill="#a67c43" d="M80 181h20v38H80z"/><path d="M90 20 18 172h25L8 207h164l-35-35h25z" fill="#0a543c"/><path d="M90 26 39 111h20l-42 64h145l-42-64h21z" fill="#187552"/><path d="M90 30 53 92h74z" fill="#2f9261"/><path d="M52 91q32 24 76 0M37 131q53 35 105 1M25 175q70 37 132-1" fill="none" stroke="#f4ce7b" strokeWidth="4" strokeLinecap="round"/><path d="M90 0l6 16 17 1-13 10 4 17-14-10-14 10 4-17-13-10 17-1z" fill="#ffe5a0"/>
 {[[77,65],[103,86],[55,122],[93,131],[125,146],[53,173],[83,178],[117,190],[143,188]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r="5.8" fill={["#ef4050","#ffe2a0","#85d7b0"][i%3]} stroke="#fff3cf" strokeWidth=".8"/>)}
 </svg></div>
 <div className="chalin-grand-gifts"><i/><i/><i/></div>
 </div>;
}
export function ChristmasPreferences(){
 const phase=useCelebrationPhase();
 const [sound,setSound]=useState(soundEnabled);
 useEffect(()=>{const sync=e=>setSound(Boolean(e.detail));window.addEventListener(soundEvent,sync);return()=>window.removeEventListener(soundEvent,sync);},[]);
 if(phase==="off")return null;
 return <details className="chalin-grand-preferences"><summary>Festive settings</summary><div className="chalin-grand-preferences-panel">
 <label><input type="checkbox" checked={sound} onChange={e=>{setSound(e.target.checked);setSoundEnabled(e.target.checked);}}/> Seasonal background music and spoken greeting</label>
 <small>Automatically plays after sign-in where supported. If blocked, your next normal tap enables it.</small>
 <details><summary>Music credits · {CHRISTMAS_RECORDINGS.length} recordings</summary><ul>{CHRISTMAS_RECORDINGS.map(track=><li key={track.file}><a href={recordingCredit(track)} target="_blank" rel="noreferrer">{track.title}</a> — {track.artist}; <a href={track.license==="CC BY 3.0"?"https://creativecommons.org/licenses/by/3.0/":track.license==="CC BY-SA 4.0"?"https://creativecommons.org/licenses/by-sa/4.0/":"https://creativecommons.org/publicdomain/mark/1.0/"} target="_blank" rel="noreferrer">{track.license}</a>. Original audio, unchanged.</li>)}</ul></details>
 </div></details>;
}
export function ChristmasGreeting({kind="home"}){
 const {user}=useAuth();
 const phase=useCelebrationPhase();
 const [date,setDate]=useState(()=>new Date());
 useEffect(()=>{if(phase!=="christmas")return;const timer=window.setInterval(()=>setDate(new Date()),60000);return()=>window.clearInterval(timer);},[phase]);
 if(phase==="off")return null;
 const countdown=christmasCountdown(date);
 const name=String(user?.full_name||user?.name||"").trim().split(/\s+/)[0];
 const title=phase==="new-year"?(kind==="portal"&&name?`Happy New Year, ${name}!`:"Happy New Year 2027!"):(kind==="portal"&&name?`Merry Christmas, ${name}!`:"Merry Christmas & a Happy New Year!");
 return <section className={`chalin-xmas-greeting chalin-xmas-greeting--${kind}`} aria-label="Seasonal greetings">
 <div className="chalin-grand-ribbon" aria-hidden="true"/><div className="chalin-xmas-copy"><small>{phase==="new-year"?"CHALIN03 · WELCOME TO 2027":"CHALIN03 · THE GRAND CELEBRATION"}</small><strong>{title}</strong><span>{phase==="new-year"?(kind==="home"?"Thank you for your trust. May 2027 bring you and your family joy, success and prosperity.":"Thank you for your dedication. Wishing the entire CHALIN03 family a prosperous 2027."):(kind==="home"?"From the CHALIN03 family to yours — thank you for your trust. May this season bring peace, joy and prosperity.":"Thank you for your hard work and dedication. Wishing our entire CHALIN03 family a joyful Christmas and a prosperous new year.")}</span>
 {phase==="christmas"&&<div className="chalin-grand-countdown"><b>{countdown.days===0?"✦":countdown.days}</b><span>{countdown.days===0?`Happy ${countdown.label}!`:`days until ${countdown.label}`}</span></div>}
 {kind==="portal"&&<ChristmasPreferences/>}</div><FestiveScene/>
 </section>;
}
export function ChristmasLoading({message="Restoring your secure session…",compact=false}){
 const phase=useCelebrationPhase();
 if(phase==="off")return compact?null:<div role="status" style={{minHeight:"12rem",display:"grid",placeItems:"center"}}>{message}</div>;
 return <div className={`chalin-xmas-loading${compact?" is-compact":""}`} role="status" aria-live="polite"><FestiveScene/><div className="chalin-grand-loader-copy"><small>{phase==="new-year"?"CHALIN03 · WELCOME TO 2027":"CHALIN03 · CHRISTMAS EXPRESS"}</small><strong>{phase==="new-year"?"Happy New Year!":"Merry Christmas!"}</strong><span>{message}</span><div className="chalin-xmas-progress" aria-hidden="true"><i/></div></div></div>;
}

export default function ChristmasExperience(){
 const {isLoggedIn,loading}=useAuth();
 const location=useLocation();
 const phase=useCelebrationPhase();
 const season=phase!=="off";
 const [sound,setSound]=useState(soundEnabled);
 const audioRef=useRef(null),greeted=useRef(false),playlist=useRef(null),index=useRef(0),failures=useRef(0),speechTimer=useRef(0),portalRef=useRef(false);
 const [welcome,setWelcome]=useState(null);
 const admittedScope=useRef("");
 const ducked=useRef(false);
 const setSpeechActive=useCallback(active=>{
  ducked.current=active;
  if(audioRef.current)audioRef.current.volume=active ? .12 : .45;
 },[]);
 const dismissWelcome=useCallback(()=>setWelcome(null),[]);
 const hostname=window.location.hostname;
 const staffHost=["staff.chalin03.com","work.chalin03.com"].includes(hostname);
 const companyHost=hostname==="chalin03.com"||hostname.endsWith(".chalin03.com");
 const publicPath=["/shop","/enquire","/excavators","/heavy-machines","/motorcycles","/automobiles","/gold","/machine-transport","/equipment-hire-services","/customer-help"].includes(location.pathname);
 const portal=season&&isLoggedIn&&!loading&&location.pathname!=="/login"&&!publicPath&&(staffHost||!companyHost||location.pathname!=="/");
 const portalEntry=staffHost||location.pathname==="/login"||portal;
 const welcomeScope=phase==="new-year"&&!loading?(portalEntry?"portal":"website"):"";
 useEffect(()=>{
  if(!welcomeScope){admittedScope.current="";setWelcome(null);return;}
  if(admittedScope.current===welcomeScope)return;
  admittedScope.current=welcomeScope;
  setWelcome(claimWelcome(welcomeScope)?welcomeScope:null);
 },[welcomeScope]);
 useEffect(()=>{const sync=e=>setSound(Boolean(e.detail));window.addEventListener(soundEvent,sync);return()=>window.removeEventListener(soundEvent,sync);},[]);
 useEffect(()=>{document.documentElement.classList.toggle("chalin-xmas-season",season);return()=>document.documentElement.classList.remove("chalin-xmas-season");},[season]);
 useEffect(()=>{
  portalRef.current=portal&&sound;
  if(!portal||!sound){
   if(audioRef.current){audioRef.current.pause();audioRef.current.removeAttribute("src");audioRef.current.load();}
   window.clearTimeout(speechTimer.current);
   if(greeted.current){try{window.speechSynthesis?.cancel();}catch{/* optional speech */}}
   greeted.current=false;playlist.current=null;index.current=0;failures.current=0;return;
  }
  const audio=new Audio();
  audio.preload="auto";audio.volume=ducked.current ? .12 : .45;audioRef.current=audio;
  let lastPlayed=lastRecording();
  playlist.current=shuffleChristmasRecordings(lastPlayed);index.current=0;failures.current=0;
  let active=true,original=false;
  const attempt=()=>{
   if(!active||!portalRef.current||!christmasSeason()){audio.pause();return;}
   // Respect browser autoplay policy. Retry only on actual user interactions if denied.
   const track=playlist.current[index.current];
   if(!audio.src)audio.src=recordingSource(track);
   audio.play().then(()=>{
    if(!active||!portalRef.current||!christmasSeason()){audio.pause();return;}
    if(playlist.current[index.current]!==track)return;
    lastPlayed=track.file;rememberRecording(lastPlayed);
    failures.current=0;
    if(phase==="christmas"&&!greeted.current){greeted.current=true;speechTimer.current=speakGreeting(audio)||0;}
   }).catch(()=>{});
  };
  const advance=()=>{
   if(!active||!portalRef.current||!christmasSeason()){audio.pause();return;}
   original=false;
   index.current++;
   if(index.current>=playlist.current.length){playlist.current=shuffleChristmasRecordings(lastPlayed);index.current=0;}
   audio.src=recordingSource(playlist.current[index.current]);attempt();
  };
  const handleError=()=>{if(!active||!christmasSeason()){audio.pause();return;}const track=playlist.current[index.current];if(!original&&/\.(ogg|oga)$/i.test(track.file)){original=true;audio.src=recordingSource(track,true);attempt();return;}failures.current++;if(failures.current<CHRISTMAS_RECORDINGS.length)advance();else audio.pause();};
  const unlock=()=>{if(audio.paused&&failures.current<CHRISTMAS_RECORDINGS.length)attempt();};
  audio.addEventListener("ended",advance);audio.addEventListener("error",handleError);
  document.addEventListener("pointerdown",unlock,{passive:true});document.addEventListener("keydown",unlock);
  attempt();
  return()=>{active=false;portalRef.current=false;audio.pause();audio.removeEventListener("ended",advance);audio.removeEventListener("error",handleError);audio.removeAttribute("src");audio.load();audioRef.current=null;document.removeEventListener("pointerdown",unlock);document.removeEventListener("keydown",unlock);window.clearTimeout(speechTimer.current);if(greeted.current){try{window.speechSynthesis?.cancel();}catch{/* optional speech */}}greeted.current=false;};
 },[portal,sound,phase]);
 if(!season)return null;
 return <>
 {welcome&&phase==="new-year"&&welcome===welcomeScope&&<NewYearWelcome key={welcome} portal={welcome==="portal"} sound={sound} onDismiss={dismissWelcome} onSpeechActive={setSpeechActive}/>}
 <div className="chalin-grand-garland" aria-hidden="true"><svg viewBox="0 0 1200 45" preserveAspectRatio="none"><path d="M0 0Q75 48 150 0T300 0T450 0T600 0T750 0T900 0T1050 0T1200 0" stroke="#174f39" strokeWidth="14" fill="none"/><path d="M0 0Q75 48 150 0T300 0T450 0T600 0T750 0T900 0T1050 0T1200 0" stroke="#d5ae59" strokeWidth="2" fill="none" strokeDasharray="3 14"/>{Array.from({length:8},(_,i)=><g key={i} transform={`translate(${75+i*150},18)`}><path d="M0-3v9" stroke="#e3c47a"/><circle cy="11" r="6" fill={i%2?"#d9ad56":"#c42e43"} stroke="#f9d995" strokeWidth="1"/></g>)}</svg></div>
 <div className="chalin-xmas-lights" aria-hidden="true">{Array.from({length:28},(_,i)=><i key={i} style={{"--bulb":["#f0bf62","#d54b55","#50be93","#f8ead2"][i%4]}}/>)}</div>
 <div className="chalin-xmas-snow" aria-hidden="true">{SNOW.map((s,i)=><i key={i} style={{left:s.left+"%",animationDelay:s.delay+"s",animationDuration:s.duration+"s",width:s.size,height:s.size}}/>)}</div>
 </>;
}
