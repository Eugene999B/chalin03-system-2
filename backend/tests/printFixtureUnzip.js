const zlib=require("node:zlib");
function readPart(input,part="word/document.xml"){
 const b=Buffer.from(input);let o=0;
 while(o+30<=b.length&&b.readUInt32LE(o)===0x04034b50){
 const method=b.readUInt16LE(o+8),size=b.readUInt32LE(o+18),n=b.readUInt16LE(o+26),extra=b.readUInt16LE(o+28);
 const name=b.subarray(o+30,o+30+n).toString(),start=o+30+n+extra;
 if(name===part)return (method===8?zlib.inflateRawSync(b.subarray(start,start+size)):b.subarray(start,start+size)).toString("utf8");
 o=start+size;
 }
 throw Error("Missing OOXML part "+part);
}
module.exports={readPart};
