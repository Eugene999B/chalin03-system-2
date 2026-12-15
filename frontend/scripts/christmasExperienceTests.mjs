import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {christmasSeason} from "../src/utils/christmasCarols.js";
import {CHRISTMAS_RECORDINGS,recordingSource,recordingCredit,christmasCountdown} from "../src/utils/christmasRecordings.js";
assert.equal(christmasSeason(new Date("2026-12-15T12:00:00Z")),true);
assert.equal(christmasSeason(new Date("2027-01-06T23:59:59Z")),true);
assert.equal(christmasSeason(new Date("2027-01-07T00:00:00Z")),false);
assert.equal(christmasSeason(new Date("2026-11-30T23:59:59Z")),false);
assert.deepEqual(christmasCountdown(new Date("2026-12-15T12:00Z")),{label:"Christmas Day",days:10});
assert.deepEqual(christmasCountdown(new Date("2026-12-31T12:00Z")),{label:"New Year",days:1});
assert.equal(CHRISTMAS_RECORDINGS.length,20);
assert.equal(new Set(CHRISTMAS_RECORDINGS.map(c=>c.file)).size,20);
for(const track of CHRISTMAS_RECORDINGS){
 assert.equal(track.hashPrefix,createHash("md5").update(track.file.replaceAll(" ","_")).digest("hex").slice(0,2));
 assert.ok(["Public domain","CC BY 3.0","CC BY-SA 4.0"].includes(track.license));
 assert.ok(track.artist&&track.title);
 assert.equal(new URL(recordingSource(track)).hostname,"upload.wikimedia.org");
 assert.ok(recordingSource(track).endsWith(".mp3"));
 assert.equal(new URL(recordingCredit(track)).hostname,"commons.wikimedia.org");
}
const source=readFileSync(new URL("../src/components/ChristmasExperience.jsx",import.meta.url),"utf8");
assert.ok(source.includes("new Audio()"));
assert.ok(!source.includes("createOscillator")&&!source.includes("chalin-xmas-player"));
assert.ok(source.includes("audio.pause()")&&source.includes("pointerdown")&&source.includes("Festive settings"));
const headers=readFileSync(new URL("../public/_headers",import.meta.url),"utf8");
assert.match(headers,/media-src 'self' blob: https:\/\/upload\.wikimedia\.org;/);
console.log("Grand Christmas season, twenty recording paths and sound preferences passed.");
