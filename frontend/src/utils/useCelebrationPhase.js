import { useSyncExternalStore } from "react";
import { celebrationPhase, nextCelebrationBoundary } from "./christmasCarols.js";

// A single shared clock updates decorations, loading screens and audio at the
// precise deadline. Resume/visibility events also catch a suspended browser up.
const listeners = new Set();
let timer = null;
function refresh() {
 if (timer !== null) window.clearTimeout(timer);
 timer = null;
 if (!listeners.size) return;
 const boundary = nextCelebrationBoundary();
 if (boundary !== null) {
  timer = window.setTimeout(refresh, Math.max(0, Math.min(boundary - Date.now(), 2147483647)));
 }
 for (const listener of listeners) listener();
}
function subscribe(listener) {
 listeners.add(listener);
 if (listeners.size === 1) {
  window.addEventListener("focus", refresh);
  window.addEventListener("pageshow", refresh);
  document.addEventListener("visibilitychange", refresh);
  refresh();
 }
 return () => {
  listeners.delete(listener);
  if (!listeners.size) {
   if (timer !== null) window.clearTimeout(timer);
   timer = null;
   window.removeEventListener("focus", refresh);
   window.removeEventListener("pageshow", refresh);
   document.removeEventListener("visibilitychange", refresh);
  }
 };
}
const snapshot = () => celebrationPhase();
export function useCelebrationPhase() {
 return useSyncExternalStore(subscribe, snapshot, snapshot);
}
