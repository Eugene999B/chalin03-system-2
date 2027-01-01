// One-off CHALIN03 2026/27 celebration; Ghana uses UTC year-round.
// Do not use a recurring month/day rule: the celebration must not return automatically.
export const CELEBRATION_START = Date.parse("2026-12-01T00:00:00Z");
export const NEW_YEAR_START = Date.parse("2027-01-01T00:00:00Z");
export const CELEBRATION_END = Date.parse("2027-01-06T00:00:00Z");

export function celebrationPhase(date = new Date()) {
 const time = Number(date);
 if (!Number.isFinite(time) || time < CELEBRATION_START || time >= CELEBRATION_END) return "off";
 return time < NEW_YEAR_START ? "christmas" : "new-year";
}
export function christmasSeason(date = new Date()) {
 return celebrationPhase(date) !== "off";
}
export function newYearSeason(date = new Date()) {
 return celebrationPhase(date) === "new-year";
}
export function nextCelebrationBoundary(date = new Date()) {
 const time = Number(date);
 if (!Number.isFinite(time)) return null;
 return [CELEBRATION_START, NEW_YEAR_START, CELEBRATION_END].find(boundary => boundary > time) ?? null;
}

// The public website and signed-in portal each receive one welcome per tab
// session. The in-memory set is a fallback when browser storage is blocked.
export function claimNewYearWelcome(scope, storage, seen) {
 if (!["website", "portal"].includes(scope)) return false;
 const key = "chalin03-new-year-2027-" + scope;
 if (seen.has(key)) return false;
 try {
  if (storage?.getItem(key) === "seen") return false;
  storage?.setItem(key, "seen");
 } catch { /* browser storage access may be disabled */ }
 seen.add(key);
 return true;
}
