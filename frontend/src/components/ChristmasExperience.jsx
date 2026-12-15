import {useEffect,useRef,useState} from "react";
import {useLocation} from "react-router";
import {useAuth} from "../context/AuthContext";
import {CHRISTMAS_CAROLS,carolNotes,christmasSeason} from "../utils/christmasCarols";
import "../styles/christmasExperience.css";

const SNOW=Array.from({length:20},(_,i)=>({left:(i*37.7)%100,delay:-(i*1.83)%17,duration:10+(i%6)*2,size:3+(i%4)*2}));
const soundStorageName="chalin03-christmas-sound";
function stored(key,fallback){try{return localStorage.getItem(key)||fallback;}catch{return fallback;}}
function remember(key,value){try{localStorage.setItem(key,value);}catch{/* storage can be disabled */}}
function speakGreeting(){
 try{if(!window.speechSynthesis||typeof SpeechSynthesisUtterance==="undefined")return;
 const voice=new SpeechSynthesisUtterance("Ho ho ho! Merry Christmas from Chalin O Three. Wishing you and your family joy, peace and a prosperous new year.");
 voice.lang="en-GB";voice.rate=.91;voice.pitch=.8;voice.volume=.7;window.speechSynthesis.speak(voice);
 }catch{/* Voice availability depends on the device. */}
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
export function ChristmasGreeting({kind="home"}){
 if(!christmasSeason())return null;
 return <section className={`chalin-xmas-greeting chalin-xmas-greeting--${kind}`} aria-label="Christmas greetings">
 <div className="chalin-xmas-copy"><small>CHALIN03 · FESTIVE SEASON</small><strong>Merry Christmas &amp; a Happy New Year!</strong><span>{kind==="home"?"Thank you for being part of our journey. Wishing you peace, joy and prosperity.":"Wishing our CHALIN03 family a joyful Christmas and a prosperous new year."}</span></div>
 <div className="chalin-xmas-art"><ChristmasSleigh/></div>
 </section>;
}
export function ChristmasLoading({message="Restoring your secure session…",compact=false}){
 if(!christmasSeason())return compact?null:<div role="status" style={{minHeight:"12rem",display:"grid",placeItems:"center"}}>{message}</div>;
 return <div className={`chalin-xmas-loading${compact?" is-compact":""}`} role="status" aria-live="polite"><div className="chalin-xmas-loader-track"><ChristmasSleigh/></div><strong>Merry Christmas!</strong><span>{message}</span><div className="chalin-xmas-progress" aria-hidden="true"><i/></div></div>;
}

function stopAudio(engine){
 if(!engine)return;
 window.clearTimeout(engine.timer);
 for(const node of engine.nodes){try{node.stop();}catch{/* already ended */}}
 engine.nodes.clear();
 engine.output?.disconnect();engine.output=null;
}
function playCarol(engine,index,onFinish,volume){
 stopAudio(engine);
 const song=CHRISTMAS_CAROLS[index],ctx=engine.ctx;
 const output=ctx.createGain();output.gain.value=volume;
 output.connect(ctx.destination);engine.output=output;
 let time=ctx.currentTime+.08;
 for(const {frequency,duration} of carolNotes(song)){
  for(const [ratio,strength] of [[1,.29],[2,.045]]){
   const osc=ctx.createOscillator(),gain=ctx.createGain();
   osc.type="sine";osc.frequency.value=frequency*ratio;
   gain.gain.setValueAtTime(.0001,time);gain.gain.exponentialRampToValueAtTime(strength,time+.025);
   gain.gain.exponentialRampToValueAtTime(.0001,time+Math.max(.055,duration*.87));
   osc.connect(gain);gain.connect(output);
   engine.nodes.add(osc);osc.onended=()=>{engine.nodes.delete(osc);osc.disconnect();gain.disconnect();};
   osc.start(time);osc.stop(time+duration);
  }
  time+=duration;
 }
 const wait=Math.max(0,(time-ctx.currentTime)*1000+650);
 engine.timer=window.setTimeout(()=>{output.disconnect();engine.output=null;onFinish();},wait);
}
export default function ChristmasExperience(){
 const {isLoggedIn,loading}=useAuth();
 const location=useLocation();
 const [season,setSeason]=useState(()=>christmasSeason());
 const [sound,setSound]=useState(()=>stored(soundStorageName,"on")!=="off");
 const [playing,setPlaying]=useState(false),[track,setTrack]=useState(0),[volume,setVolume]=useState(.25),[expanded,setExpanded]=useState(false),[blocked,setBlocked]=useState(false),[retry,setRetry]=useState(0),[minimized,setMinimized]=useState(false);
 const audio=useRef(null),greeted=useRef(false);
 const hostname=window.location.hostname;
 const staffHost=["staff.chalin03.com","work.chalin03.com"].includes(hostname);
 const publicPath=["/shop","/enquire","/excavators","/heavy-machines","/motorcycles","/automobiles","/gold","/machine-transport","/equipment-hire-services","/customer-help"].includes(location.pathname);
 const portal=season&&isLoggedIn&&!loading&&location.pathname!=="/login"&&!publicPath&&(staffHost||!hostname.endsWith("chalin03.com")||location.pathname!=="/");
 useEffect(()=>{const timer=window.setInterval(()=>setSeason(christmasSeason()),60000);return()=>window.clearInterval(timer);},[]);
 useEffect(()=>{document.documentElement.classList.toggle("chalin-xmas-season",season);return()=>document.documentElement.classList.remove("chalin-xmas-season");},[season]);
 // Unlock audio on the user's normal login interaction; never read credentials or intercept the event.
 useEffect(()=>{
  if(!season||!sound)return;
  const unlock=()=>{
   if(!audio.current){
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio)return;
    try{audio.current={ctx:new Audio(),timer:0,nodes:new Set()};}catch{return;}
   }
   audio.current.ctx.resume().then(()=>{if(portal&&blocked){setBlocked(false);setRetry(v=>v+1);}}).catch(()=>{});
  };
  document.addEventListener("pointerdown",unlock,{passive:true});document.addEventListener("keydown",unlock);
  return()=>{document.removeEventListener("pointerdown",unlock);document.removeEventListener("keydown",unlock);};
 },[season,sound,portal,blocked]);
 useEffect(()=>{
  if(!portal||!sound){stopAudio(audio.current);setPlaying(false);if(!portal)greeted.current=false;return;}
  let active=true;
  async function start(){
   try{
    const Audio=window.AudioContext||window.webkitAudioContext;
    if(!Audio){setBlocked(true);return;}
    if(!audio.current)audio.current={ctx:new Audio(),timer:0,nodes:new Set()};
    const engine=audio.current;
    await Promise.race([engine.ctx.resume(),new Promise(resolve=>window.setTimeout(resolve,800))]);
    if(!active)return;
    if(engine.ctx.state!=="running"){setBlocked(true);setPlaying(false);return;}
    setBlocked(false);setPlaying(true);
    if(!greeted.current){greeted.current=true;speakGreeting();}
    playCarol(engine,track,()=>{if(active)setTrack(i=>(i+1)%CHRISTMAS_CAROLS.length);},volume);
   }catch{if(active){setBlocked(true);setPlaying(false);}}
  }
  start();
  return()=>{active=false;stopAudio(audio.current);};
 },[portal,sound,track,volume,retry]);
 useEffect(()=>()=>{stopAudio(audio.current);audio.current?.ctx.close().catch(()=>{});audio.current=null;},[]);
 async function toggle(){
  if(playing){try{window.speechSynthesis?.cancel();}catch{/* optional voice */}setSound(false);remember(soundStorageName,"off");stopAudio(audio.current);setPlaying(false);return;}
  setSound(true);remember(soundStorageName,"on");
  try{
   const Audio=window.AudioContext||window.webkitAudioContext;
   if(!Audio){setBlocked(true);return;}
   if(!audio.current)audio.current={ctx:new Audio(),timer:0,nodes:new Set()};
   await audio.current.ctx.resume();
   setBlocked(false);setRetry(v=>v+1);
  }catch{setBlocked(true);}
 }
 if(!season)return null;
 return <>
  <div className="chalin-xmas-lights" aria-hidden="true">{Array.from({length:20},(_,i)=><i key={i} style={{"--bulb": ["#f0bf62","#d54b55","#50be93","#f8ead2"][i%4]}}/>)}</div>
  <div className="chalin-xmas-snow" aria-hidden="true">{SNOW.map((s,i)=><i key={i} style={{left:s.left+"%",animationDelay:s.delay+"s",animationDuration:s.duration+"s",width:s.size,height:s.size}}/>)}</div>
  {portal&&minimized&&<button type="button" className="chalin-xmas-player-mini" aria-label="Show Christmas music controls" onClick={()=>setMinimized(false)}>♫</button>}
  {portal&&!minimized&&<aside className="chalin-xmas-player" aria-label="Christmas music">
   <div className="chalin-xmas-player-row"><span aria-hidden="true" className="chalin-xmas-player-icon">♫</span><div><small>CHRISTMAS RADIO</small><strong>{CHRISTMAS_CAROLS[track].title}</strong></div><button type="button" onClick={toggle} aria-label={playing?"Pause Christmas music":"Play Christmas music"}>{playing?"Ⅱ":"▶"}</button><button type="button" onClick={()=>setExpanded(v=>!v)} aria-label="Christmas music options" aria-expanded={expanded}>⋯</button><button type="button" onClick={()=>{setExpanded(false);setMinimized(true);}} aria-label="Minimize Christmas music controls">−</button></div>
   {blocked&&<p className="chalin-xmas-audio-note">Tap play to enable sound on this device.</p>}
   {expanded&&<div className="chalin-xmas-player-options"><label>Choose a carol<select value={track} onChange={e=>setTrack(Number(e.target.value))}>{CHRISTMAS_CAROLS.map((song,i)=><option key={song.title} value={i}>{song.title}</option>)}</select></label><label>Volume<input type="range" min="0.05" max=".55" step=".05" value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label><div><button type="button" onClick={()=>setTrack(i=>(i+CHRISTMAS_CAROLS.length-1)%CHRISTMAS_CAROLS.length)}>Previous</button><button type="button" onClick={()=>setTrack(i=>(i+1)%CHRISTMAS_CAROLS.length)}>Next carol</button></div><small>Traditional instrumental carols · {CHRISTMAS_CAROLS.length} tracks</small></div>}
  </aside>}
 </>;
}
