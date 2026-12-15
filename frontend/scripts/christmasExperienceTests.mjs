import assert from "node:assert/strict";
import {CHRISTMAS_CAROLS,carolNotes,christmasSeason} from "../src/utils/christmasCarols.js";
assert.equal(christmasSeason(new Date("2026-12-15T12:00:00Z")),true);
assert.equal(christmasSeason(new Date("2027-01-06T23:59:59Z")),true);
assert.equal(christmasSeason(new Date("2027-01-07T00:00:00Z")),false);
assert.equal(christmasSeason(new Date("2026-11-30T23:59:59Z")),false);
assert.ok(CHRISTMAS_CAROLS.length>10);
assert.equal(new Set(CHRISTMAS_CAROLS.map(c=>c.title)).size,CHRISTMAS_CAROLS.length);
for(const song of CHRISTMAS_CAROLS){
 const notes=carolNotes(song);
 assert.ok(notes.length>=20,song.title);
 assert.ok(notes.every(n=>Number.isFinite(n.frequency)&&n.frequency>100&&n.frequency<1200&&Number.isFinite(n.duration)&&n.duration>0),song.title);
 const seconds=notes.reduce((sum,n)=>sum+n.duration,0);
 assert.ok(seconds>15&&seconds<120,song.title);
}
console.log("Christmas season boundaries and "+CHRISTMAS_CAROLS.length+" carol scores passed.");
