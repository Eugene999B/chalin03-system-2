// Traditional public-domain carol melodies. Original browser-synthesized chime arrangements.
// Note syntax: pitch (C4, F#4, Bb4) and optional beat length after a colon.
// No external recordings, network requests, or copyrighted modern arrangements.
export const CHRISTMAS_CAROLS = [
 {title:"Jingle Bells",bpm:114,notes:"E4 E4 E4:2 E4 E4 E4:2 E4 G4 C4 D4 E4:4 F4 F4 F4 F4 F4 E4 E4 E4 E4 D4 D4 E4 D4:2 G4:2 E4 E4 E4:2 E4 E4 E4:2 E4 G4 C4 D4 E4:4 F4 F4 F4 F4 F4 E4 E4 E4 G4 G4 F4 D4 C4:4"},
 {title:"Deck the Halls",bpm:110,notes:"G4:1.5 F4:0.5 E4 D4 C4 D4 E4 C4 D4:0.5 E4:0.5 F4:0.5 D4:0.5 E4:1.5 D4:0.5 C4 B3 C4:2 G4:1.5 F4:0.5 E4 D4 C4 D4 E4 C4 D4:0.5 E4:0.5 F4:0.5 D4:0.5 E4:1.5 D4:0.5 C4 B3 C4:2"},
 {title:"Silent Night",bpm:77,notes:"G4:1.5 A4:0.5 G4 E4:3 G4:1.5 A4:0.5 G4 E4:3 D5:2 D5 B4:3 C5:2 C5 G4:3 A4:2 A4 C5:1.5 B4:0.5 A4 G4:1.5 A4:0.5 G4 E4:3 A4:2 A4 C5:1.5 B4:0.5 A4 G4:1.5 A4:0.5 G4 E4:3"},
 {title:"Joy to the World",bpm:105,notes:"C5:2 B4:1.5 A4:0.5 G4:3 F4 E4:2 D4:2 C4:3 G4 A4:3 A4 B4:3 B4 C5:4 C5 C5 B4 A4 G4 G4:1.5 F4:0.5 E4 C5 C5 B4 A4 G4 G4:1.5 F4:0.5 E4 E4 E4 E4 E4:0.5 F4:0.5 G4:3 F4 E4 D4 D4 D4 E4:0.5 F4:0.5 E4:2 D4:2 C4:4"},
 {title:"We Wish You a Merry Christmas",bpm:116,notes:"G4 C5 C5 D5 C5 B4 A4:2 A4 A4 D5 D5 E5 D5 C5 B4:2 G4 G4 E5 E5 F5 E5 D5 C5:2 A4 G4 G4 A4 D5 B4 C5:3 G4 C5 C5 C5 B4:2 B4 C5 B4 A4 G4:2 D5 E5 D5 C5 G5 G4 G4 G4 A4 D5 B4 C5:3"},
 {title:"The First Noel",bpm:85,notes:"E4:0.5 D4:0.5 C4:1.5 D4:0.5 E4:0.5 F4:0.5 G4:2 A4:0.5 B4:0.5 C5 B4 A4 G4 A4 B4 C5 G4 F4 E4:2 E4:0.5 D4:0.5 C4:1.5 D4:0.5 E4:0.5 F4:0.5 G4:2 A4:0.5 B4:0.5 C5 B4 A4 G4 A4 B4 C5 G4 F4 E4:2"},
 {title:"O Come, All Ye Faithful",bpm:96,notes:"C4:2 C4 G4 C4:2 D4 G4:2 E4 D4 E4 F4 E4:2 D4 C4:2 B3 A3 B3 C4:2 D4 E4 B3 A3 G3:3 G4 G4 F4 E4 F4 E4 D4 E4 D4 C4 B3 C4:2 G4 E4 D4 C4:3"},
 {title:"Hark! The Herald Angels Sing",bpm:100,notes:"C4 F4 F4:1.5 E4:0.5 F4 A4 A4 G4 C5 C5 C5:1.5 Bb4:0.5 A4 G4 A4:2 C4 F4 F4:1.5 E4:0.5 F4 A4 A4 G4 C5 G4 G4:1.5 E4:0.5 E4 D4 C4:2 C5 C5 C5 F4 Bb4 A4 A4 G4 C5 C5 C5 F4 Bb4 A4 A4 G4"},
 {title:"God Rest Ye Merry, Gentlemen",bpm:100,notes:"E4 E4 B4 B4 A4 G4 F#4 E4 D4 E4 F#4 G4 A4 B4:2 E4 E4 B4 B4 A4 G4 F#4 E4 D4 E4 F#4 G4 A4 B4:2 B4 C5 A4 B4 C5 D5 E5 B4 A4 G4 E4 F#4 G4 A4 B4:2"},
 {title:"Good King Wenceslas",bpm:104,notes:"G4 G4 G4 A4 G4 G4 D4:2 E4 D4 E4 F#4 G4 G4 G4:2 G4 G4 G4 A4 G4 G4 D4:2 E4 D4 E4 F#4 G4 G4 G4:2 D5 C5 B4 A4 B4 A4 G4:2 E4 D4 E4 F#4 G4 G4 G4:2"},
 {title:"O Christmas Tree",bpm:94,notes:"G3 C4 C4 C4:1.5 D4:0.5 E4 E4 E4:1.5 E4:0.5 D4 E4 F4 B3 D4 C4:2 G3 C4 C4 C4:1.5 D4:0.5 E4 E4 E4:1.5 E4:0.5 D4 E4 F4 B3 D4 C4:2 G4 G4 E4 A4 G4 G4 F4 F4 F4 D4 G4 F4 F4 E4"},
 {title:"Away in a Manger",bpm:84,notes:"C5 C5 B4 A4 A4 G4 F4 F4 E4 D4 C4:2 C4 D4 D4 E4 C4 E4 G4 F4 D4 C4:3 C5 C5 B4 A4 A4 G4 F4 F4 E4 D4 C4:2 C4 D4 D4 E4 C4 E4 G4 F4 D4 C4:3"},
 {title:"Auld Lang Syne",bpm:90,notes:"G3 C4:1.5 C4:0.5 C4 E4 D4:1.5 C4:0.5 D4 E4 C4:1.5 C4:0.5 E4 G4 A4:3 A4 G4:1.5 E4:0.5 E4 C4 D4:1.5 C4:0.5 D4 E4 C4:1.5 A3:0.5 A3 G3 C4:3 A4 G4:1.5 E4:0.5 E4 C4 D4:1.5 C4:0.5 D4 A4 G4:1.5 E4:0.5 E4 G4 A4:3 C5 G4:1.5 E4:0.5 E4 C4 D4:1.5 C4:0.5 D4 E4 C4:1.5 A3:0.5 A3 G3 C4:3"}
];
export function christmasSeason(date=new Date()){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Accra",month:"numeric",day:"numeric"}).formatToParts(date);
 const month=Number(parts.find(p=>p.type==="month")?.value),day=Number(parts.find(p=>p.type==="day")?.value);
 return month===12||(month===1&&day<=6);
}
export function carolNotes(song){
 const pitches={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
 const beat=60/song.bpm;
 return song.notes.split(/\s+/).map(token=>{
  const [note,len]=token.split(":");
  const match=/^([A-G])([#b]?)(\d)$/.exec(note);
  if(!match)throw new Error("Invalid carol note");
  const [,pitch,accidental,octave]=match;
  const midi=12*(Number(octave)+1)+pitches[pitch]+(accidental==="#"?1:accidental==="b"?-1:0);
  return {frequency:440*2**((midi-69)/12),duration:beat*Number(len||1)};
 });
}
