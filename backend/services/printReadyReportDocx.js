"use strict";
const {zip}=require("./managementDocxWriter");
const {paragraph,sectionProperties,footerXml,footerRel,footerType,gridTable,printTables}=require("./printDocxTable");
const MIME="application/vnd.openxmlformats-officedocument.wordprocessingml.document";
function pack(body,landscape){
 const document='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'+body.join("")+sectionProperties(landscape)+'</w:body></w:document>';
 return zip([
  {name:"[Content_Types].xml",data:'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+footerType+'</Types>'},
  {name:"_rels/.rels",data:'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'},
  {name:"word/document.xml",data:document},
  {name:"word/footer1.xml",data:footerXml},
  {name:"word/_rels/document.xml.rels",data:'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+footerRel+'</Relationships>'}
 ]);
}
function buildPrintReportDocx({title,description="",branch="",period="",periodBanner="",generated="",generatedBy="",metadata=[],metrics=[],sections=[],note=""}){
 const landscape=sections.some(s=>s.columns?.length>5);
 const body=[paragraph("CHALIN 03 COMPANY LIMITED",{bold:true,color:"173B68",size:11}),paragraph(title,{heading:1}),paragraph(description,{size:10})];
 if(periodBanner)body.push(gridTable([{header:true,cells:[{value:periodBanner}]}],{landscape}));
 const meta=[["Store",branch],["Period",period],["Prepared by",generatedBy],["Generated",generated],...metadata].filter(([,v])=>v!==undefined&&v!==null&&String(v)!=="");
 if(meta.length){
  const lines=[];for(let i=0;i<meta.length;i+=2){const a=meta[i],b=meta[i+1]||["",""];lines.push({cells:[{value:a[0],bold:true},{value:a[1]},{value:b[0],bold:true},{value:b[1]}]});}
  body.push(gridTable(lines,{landscape,weights:[1,2,1,2],headerCount:0}));
 }
 if(metrics.length){
  body.push(paragraph("Summary and controls",{heading:2}));
  const pairs=[];for(let i=0;i<metrics.length;i+=2){
   const a=metrics[i],b=metrics[i+1]||["",""];
   const pair=([label,value])=>[{value:label},{value:typeof value==="number"?value.toLocaleString("en-GH",{minimumFractionDigits:/\(GHS\)/.test(label)?2:0,maximumFractionDigits:6}):String(value??""),numeric:typeof value==="number"}];
   pairs.push({cells:[...pair(a),...pair(b)]});
  }
  body.push(gridTable([{header:true,cells:[{value:"Measure"},{value:"Recorded value"},{value:"Measure"},{value:"Recorded value"}]},...pairs],{landscape,weights:[2,1,2,1]}));
 }
 for(const s of sections)body.push(printTables(s.columns,s.rows,{landscape,name:s.name+(s.rows?" ("+s.rows.length+" records)":""),showName:true}));
 if(note)body.push(paragraph(note,{size:9,color:"526A7D"}));
 return pack(body,landscape);
}
// The three legacy report generators build these trusted, escaped HTML tables
// from the already-authorised report model. Convert that narrow template subset
// to real Word tables, rather than re-querying or changing accounting data.
function decode(v){
 return String(v||"").replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(_m,k)=>{
  if(k[0]==="#"){const cp=k[1].toLowerCase()==="x"?parseInt(k.slice(2),16):parseInt(k.slice(1),10);return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):"";}
  return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'",nbsp:" "}[k.toLowerCase()]||"";
 });
}
function plain(html){
 return decode(String(html||"").replace(/<br\s*\/?\s*>/gi,"\n").replace(/<[^>]+>/g," ")).replace(/[\t \f]+/g," ").replace(/ *\n */g,"\n").trim();
}
function outsideBlocks(html,body){
 const heading=/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi;
 let last=0,m;
 function addParagraphs(fragment){
  const source=fragment.replace(/<\/?(?:div|p|section|li|ul|ol|header|footer|article)\b[^>]*>|<br\s*\/?\s*>/gi,"\n");
  for(const segment of source.split(/\n+/)){const text=plain(segment);if(text)body.push(paragraph(text,{size:10}));}
 }
 while((m=heading.exec(html))){addParagraphs(html.slice(last,m.index));const text=plain(m[2]);if(text)body.push(paragraph(text,{heading:Number(m[1])===1?1:2}));last=heading.lastIndex;}
 addParagraphs(html.slice(last));
}
function parseRows(html){
 const rows=[];const headerMatch=/<thead\b[^>]*>([\s\S]*?)<\/thead>/i.exec(html),headerEnd=headerMatch?headerMatch.index+headerMatch[0].length:-1;
 for(const match of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)){
  const cells=[];let allHeaders=true;
  for(const c of match[2].matchAll(/<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi)){
   const attr=c[2],span=Math.min(32,Math.max(1,Number(/\bcolspan\s*=\s*["']?(\d+)/i.exec(attr)?.[1]||1)));
   const th=c[1].toLowerCase()==="th";allHeaders=allHeaders&&th;
   cells.push({value:plain(c[3]),span,bold:th||/class=["'][^"']*(?:label|total|subtotal)/i.test(attr),numeric:/class=["'][^"']*money/i.test(attr)});
  }
  if(cells.length)rows.push({header:(headerEnd>=0&&match.index<headerEnd)||(allHeaders&&rows.length===0),highlight:/class=["'][^"']*(?:total|subtotal)/i.test(match[1]),cells});
 }
 return rows;
}
function buildLegacyReportDocx(html){
 const content=String(html||"").match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]||String(html);
 const body=[],tables=[...content.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
 const parsed=tables.map(t=>parseRows(t[1]));
 const landscape=parsed.some(rows=>rows.some(r=>r.cells.reduce((n,c)=>n+c.span,0)>5));
 let last=0;
 tables.forEach((t,i)=>{
  outsideBlocks(content.slice(last,t.index),body);
  const rows=parsed[i];
  if(rows.length){
   const max=rows.reduce((n,r)=>Math.max(n,r.cells.reduce((s,c)=>s+c.span,0)),1);
   const header=rows.find(r=>r.header);
   const weights=header&&header.cells.length===max?header.cells.map(c=>/description|details|notes|reason|customer|product|reference|receipt/i.test(c.value)?1.6:1):undefined;
   body.push(gridTable(rows,{landscape,weights,headerCount:0}));
  }
  last=t.index+t[0].length;
 });
 outsideBlocks(content.slice(last),body);
 return pack(body,landscape);
}
function sendDocx(res,filename,buffer){
 res.setHeader("Content-Type",MIME);
 res.setHeader("Content-Disposition",'attachment; filename="'+String(filename).replace(/\.docx?$/i,"")+'.docx"');
 res.setHeader("Cache-Control","private, no-store");
 return (typeof res.status==="function"?res.status(200):res).send(Buffer.from(buffer));
}
module.exports={MIME,buildPrintReportDocx,buildLegacyReportDocx,sendDocx,parseRows};
