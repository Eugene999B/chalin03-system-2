import { useCallback, useEffect, useId, useRef, useState } from "react";
import { newYearSeason } from "../utils/christmasCarols.js";

const COLORS = ["#f4d27b", "#ffffff", "#70d9b7", "#ffc167", "#cf5974"];
const CONFETTI = Array.from({ length: 56 }, (_, i) => {
 const angle = i * Math.PI * 2 / 56;
 const distance = 105 + ((i * 47) % 155);
 return {
  x: Math.round(Math.cos(angle) * distance),
  y: Math.round(Math.sin(angle) * distance),
  rotation: 180 + (i * 67) % 540,
  delay: (i % 7) * 35,
  color: COLORS[i % COLORS.length],
 };
});
const PUBLIC_GREETING = "Happy New Year! Welcome to Chalin O Three. We wish you and your family joy, good health, success and prosperity in twenty twenty-seven.";
const STAFF_GREETING = "Happy New Year! Welcome to Chalin O Three. Thank you for your dedication. May twenty twenty-seven bring you and your family joy, success and prosperity.";

export default function NewYearWelcome({ portal, sound, onDismiss, onSpeechActive }) {
 const dialog = useRef(null);
 const utterance = useRef(null);
 const deadline = useRef(null);
 const titleId = useId();
 const descriptionId = useId();
 const [status, setStatus] = useState("ready");

 const stopSpeech = useCallback(() => {
  window.clearTimeout(deadline.current);
  deadline.current = null;
  const current = utterance.current;
  if (current) {
   utterance.current = null;
   current.onstart = null;
   current.onend = null;
   current.onerror = null;
   try { window.speechSynthesis?.cancel(); } catch { /* optional browser speech */ }
  }
  onSpeechActive(false);
 }, [onSpeechActive]);

 const playGreeting = useCallback(() => {
  if (!newYearSeason()) return;
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
   setStatus("unavailable");
   return;
  }
  stopSpeech();
  const voice = new SpeechSynthesisUtterance(portal ? STAFF_GREETING : PUBLIC_GREETING);
  voice.lang = "en-GB";
  voice.rate = 0.92;
  voice.pitch = 1;
  voice.volume = 0.95;
  utterance.current = voice;
  setStatus("preparing");
  const finish = next => {
   if (utterance.current !== voice) return;
   window.clearTimeout(deadline.current);
   deadline.current = null;
   utterance.current = null;
   onSpeechActive(false);
   setStatus(next);
  };
  voice.onstart = () => {
   if (utterance.current !== voice) return;
   if (!newYearSeason()) { stopSpeech(); return; }
   window.clearTimeout(deadline.current);
   onSpeechActive(true);
   setStatus("playing");
   deadline.current = window.setTimeout(() => {
    stopSpeech();
    setStatus("ready");
   }, 18000);
  };
  voice.onend = () => finish("played");
  voice.onerror = () => finish("ready");
  // Some browsers silently block first-load speech; leave a visible,
  // genuine user-gesture playback button instead of claiming it was heard.
  deadline.current = window.setTimeout(() => {
   if (utterance.current !== voice) return;
   stopSpeech();
   setStatus("ready");
  }, 2600);
  try { window.speechSynthesis.speak(voice); } catch { stopSpeech(); setStatus("ready"); }
 }, [portal, onSpeechActive, stopSpeech]);

 useEffect(() => {
  const element = dialog.current;
  if (!element) return;
  try { if (!element.open) element.showModal(); }
  catch { element.setAttribute("open", ""); }
  return () => { if (element.open) { if (typeof element.close === "function") element.close(); else element.removeAttribute("open"); } };
 }, []);

 useEffect(() => {
  if (!sound) { stopSpeech(); setStatus("ready"); return stopSpeech; }
  const timer = window.setTimeout(playGreeting, 300);
  return () => { window.clearTimeout(timer); stopSpeech(); };
 }, [sound, playGreeting, stopSpeech]);

 return (
  <dialog ref={dialog} className="chalin-new-year-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
   onCancel={event => { event.preventDefault(); onDismiss(); }}>
   <div className="chalin-new-year-burst" aria-hidden="true">
    {CONFETTI.map((piece, i) => <i key={i} style={{"--burst-x":piece.x+"px","--burst-y":piece.y+"px","--burst-rotation":piece.rotation+"deg","--burst-delay":piece.delay+"ms","--burst-color":piece.color}}/>)}
   </div>
   <button className="chalin-new-year-close" type="button" aria-label="Close New Year greeting" onClick={onDismiss}>×</button>
   <div className="chalin-new-year-content">
    <p className="chalin-new-year-brand">CHALIN03 COMPANY LIMITED</p>
    <span className="chalin-new-year-year" aria-hidden="true">2027</span>
    <h2 id={titleId}>Happy New Year!</h2>
    <p id={descriptionId}>{portal ? "Thank you for your hard work and dedication. May this year bring you and your family happiness, success and prosperity." : "Thank you for being part of our journey. Wishing you and your family happiness, success and prosperity in 2027."}</p>
    <div className="chalin-new-year-actions">
     {status !== "unavailable" && <button className="chalin-new-year-audio" type="button" onClick={playGreeting} disabled={status === "playing"}>
      {status === "playing" ? "Playing greeting…" : status === "played" ? "Replay greeting" : "Play spoken greeting"}
     </button>}
     <button className="chalin-new-year-continue" type="button" onClick={onDismiss}>{portal ? "Continue to portal" : "Continue to website"}</button>
    </div>
    <p className="chalin-new-year-hint" role="status">{status === "unavailable" ? "Spoken greetings are not supported on this browser." : status === "ready" && sound ? "If sound is blocked, tap Play spoken greeting." : status === "played" ? "Wishing you a wonderful year ahead." : !sound ? "Automatic sound is muted. Play the greeting if you wish." : ""}</p>
   </div>
  </dialog>
 );
}
