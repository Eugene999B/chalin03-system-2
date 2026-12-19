// Verified Commons source files; media is streamed unchanged, not re-recorded.
// Each credit is visible in the seasonal portal preferences. No synthetic music fallback.
export const CHRISTMAS_RECORDINGS=[
  {
    "title": "Deck the Halls",
    "file": "Deck the Halls (USAFB Concert Band).ogg",
    "artist": "United States Air Force Band and Singing Sergeants",
    "license": "Public domain",
    "hashPrefix": "53"
  },
  {
    "title": "Jingle Bells",
    "file": "Jingle Bells (ISRC USUAN1100187).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "4d"
  },
  {
    "title": "Carols of the Season",
    "file": "Carols of the Season - Singing Sergeants - United States Air Force Band.mp3",
    "artist": "Singing Sergeants, United States Air Force Band",
    "license": "Public domain",
    "hashPrefix": "4a"
  },
  {
    "title": "Celebration of Carols",
    "file": "Celebration of Carols - Concert Band - United States Air Force Band of the Rockies.mp3",
    "artist": "United States Air Force Band of the Rockies",
    "license": "Public domain",
    "hashPrefix": "4f"
  },
  {
    "title": "Here We Come A-Wassailing",
    "file": "Here We Come A'Wassailing - Singing Sergeants - United States Air Force Band.mp3",
    "artist": "Singing Sergeants, United States Air Force Band",
    "license": "Public domain",
    "hashPrefix": "1e"
  },
  {
    "title": "Carol of the Bells",
    "file": "Carol of the Bells - Concert Band - United States Air Force Band of the Rockies.mp3",
    "artist": "United States Air Force Band of the Rockies",
    "license": "Public domain",
    "hashPrefix": "32"
  },
  {
    "title": "Auld Lang Cha Cha Cha",
    "file": "Auld Lang Cha Cha Cha.ogg",
    "artist": "Airmen of Note; arrangement Joe Jackson",
    "license": "Public domain",
    "hashPrefix": "4b"
  },
  {
    "title": "Christmas Back Home",
    "file": "Christmas Back Home - Wild Blue Country - United States Air Force Band of the Rockies.mp3",
    "artist": "United States Air Force Band of the Rockies",
    "license": "Public domain",
    "hashPrefix": "04"
  },
  {
    "title": "Up on a Housetop",
    "file": "Up on a Housetop (ISRC USUAN1100365).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "35"
  },
  {
    "title": "We Wish You a Merry Christmas",
    "file": "We Wish you a Merry Christmas (ISRC USUAN1100369).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "a6"
  },
  {
    "title": "Angels We Have Heard on High",
    "file": "Angels We Have Heard on High (ISRC USUAN1100329).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "2f"
  },
  {
    "title": "A Christmas Overture",
    "file": "A Christmas Overture - Concert Band - United States Air Force Reserve Band.mp3",
    "artist": "United States Air Force Reserve Band",
    "license": "Public domain",
    "hashPrefix": "65"
  },
  {
    "title": "O Holy Night",
    "file": "Cantique de Noël (O Holy Night) - Concert Band - United States Air Force Band of the Golden West.mp3",
    "artist": "United States Air Force Band of the Golden West",
    "license": "Public domain",
    "hashPrefix": "a3"
  },
  {
    "title": "O Little Town of Bethlehem",
    "file": "Oh, Little Town of Bethlehem (ISRC USUAN1100307).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "fd"
  },
  {
    "title": "Jingle Bells — Calm",
    "file": "Jingle Bells (Calm) (ISRC USUAN1100188).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "8a"
  },
  {
    "title": "Deck the Halls A",
    "file": "Deck the Halls A (Kevin MacLeod) (ISRC USUAN1100263).oga",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "d9"
  },
  {
    "title": "It Came Upon a Midnight Clear",
    "file": "It Came Upon a Midnight Clear (ISRC USUAN1100191).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "1d"
  },
  {
    "title": "O Holy Night — instrumental",
    "file": "Oh Holy Night (ISRC USUAN1100127).mp3",
    "artist": "Kevin MacLeod (incompetech.com)",
    "license": "CC BY 3.0",
    "hashPrefix": "f6"
  },
  {
    "title": "Hark! The Herald Angels Sing",
    "file": "HWW Hark The Herald.ogg",
    "artist": "Richard MS Irwin (Hymns Without Words)",
    "license": "CC BY-SA 4.0",
    "hashPrefix": "06"
  },
  {
    "title": "The First Noel",
    "file": "HWW The first Nowell.ogg",
    "artist": "Richard MS Irwin (Hymns Without Words)",
    "license": "CC BY-SA 4.0",
    "hashPrefix": "59"
  }
];
// Shuffle the entire catalogue, including the opener. Keep each recording once
// per cycle and avoid repeating the previous track at a cycle/session boundary.
export function shuffleChristmasRecordings(previousFile="",random=Math.random){
 const tracks=[...CHRISTMAS_RECORDINGS];
 for(let i=tracks.length-1;i>0;i--){
  const j=Math.floor(random()*(i+1));
  [tracks[i],tracks[j]]=[tracks[j],tracks[i]];
 }
 if(tracks.length>1&&tracks[0].file===previousFile){
  const j=1+Math.floor(random()*(tracks.length-1));
  [tracks[0],tracks[j]]=[tracks[j],tracks[0]];
 }
 return tracks;
}
export function recordingSource(track,original=false){
 const file=encodeURIComponent(track.file.replaceAll(" ","_")),path=track.hashPrefix[0]+"/"+track.hashPrefix+"/"+file;
 const base="https://upload.wikimedia.org/wikipedia/commons/";
 return !original&&/\.(ogg|oga)$/i.test(track.file)?base+"transcoded/"+path+"/"+file+".mp3":base+path;
}
export function recordingCredit(track){return "https://commons.wikimedia.org/wiki/File:"+encodeURIComponent(track.file.replaceAll(" ","_"));}
export function christmasCountdown(now=new Date()){
 const year=now.getUTCFullYear(),month=now.getUTCMonth(),day=now.getUTCDate();
 if(month===11&&day<25)return {label:"Christmas Day",days:25-day};
 if(month===11&&day===25)return {label:"Christmas Day",days:0};
 if(month===11)return {label:"New Year",days:Math.ceil((Date.UTC(year+1,0,1)-Date.UTC(year,month,day))/86400000)};
 return {label:"New Year",days:0};
}
