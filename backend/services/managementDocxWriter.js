"use strict";
/**
 * Native Office Open XML (DOCX) for board-level Spare Parts intelligence.
 * Uses the Node standard library for OOXML ZIP packaging; no runtime office
 * process, uploaded template, HTML-in-.doc wrapper or network dependency.
 * All values are sourced from the same protected report model as XLSX/PDF.
 */
const zlib=require("zlib");
const print=require("./printDocxTable");
const {renderBusinessChartPng}=require("./reportPresentationCharts");
function esc(value){
  return String(value??"").replace(/[^\x09\x0a\x0d\x20-\uD7FF\uE000-\uFFFD]/g," ")
    .replaceAll("&","&amp;").replaceAll("<","&lt;")
    .replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&apos;");
}
function textRun(value,opts={}){
  const props=[];
  if(opts.bold)props.push('<w:b/>');
  if(opts.color)props.push('<w:color w:val="'+opts.color+'"/>');
  if(opts.size)props.push('<w:sz w:val="'+Number(opts.size)*2+'"/>');
  return '<w:r><w:rPr>'+props.join("")+'</w:rPr><w:t xml:space="preserve">'+
    esc(value)+'</w:t></w:r>';
}
function p(value,style="Normal",options={}){
  const props=['<w:pStyle w:val="'+esc(style)+'"/>'];
  if(options.after!==undefined)props.push('<w:spacing w:after="'+Math.floor(options.after)+'"/>');
  if(options.align)props.push('<w:jc w:val="'+esc(options.align)+'"/>');
  if(options.keep||/Heading|Title/.test(style))props.push('<w:keepNext/>');
  return '<w:p><w:pPr>'+props.join("")+'</w:pPr>'+
    textRun(value,{bold:options.bold,color:options.color,size:options.size})+'</w:p>';
}
function table(columns,records,landscape=false){
 return print.printTables(columns,records,{landscape,name:"Record detail"});
}
function picture(id,rId,alt){
  const cx=5130000,cy=2164219;
  return '<w:p><w:pPr><w:spacing w:after="65"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing>'+
    '<wp:inline distT="0" distB="0" distL="0" distR="0">'+
    '<wp:extent cx="'+cx+'" cy="'+cy+'"/>'+
    '<wp:docPr id="'+id+'" name="Source-backed chart '+id+'" descr="'+esc(alt)+'"/>'+
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
    '<pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="CHALIN03 report chart"/>'+
    '<pic:cNvPicPr/></pic:nvPicPr>'+
    '<pic:blipFill><a:blip r:embed="'+rId+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm>'+
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'+
    '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
}
const STYLES='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
'<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+
'<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Aptos" w:hAnsi="Aptos"/>'+
'<w:sz w:val="20"/><w:color w:val="23414B"/></w:rPr></w:rPrDefault></w:docDefaults>'+
[
["Normal",19,"27434E",false,60],
["ReportBrand",22,"0B6B64",true,50],
["CoverTitle",36,"123A46",true,70],
["CoverSubtitle",20,"557983",false,75],
["Title",26,"123A46",true,80],
["Heading1",23,"174450",true,80],
["Heading2",20,"0F6C66",true,65],
["Micro",16,"557F82",true,45],
["BodyNote",18,"657C83",false,70]
].map(([name,sz,color,bold,space])=>
  '<w:style w:type="paragraph" w:styleId="'+name+'"><w:name w:val="'+name+'"/>'+
  '<w:basedOn w:val="Normal"/><w:rPr><w:sz w:val="'+sz+'"/>'+
  '<w:color w:val="'+color+'"/>'+(bold?'<w:b/>':'')+'</w:rPr>'+
  '<w:pPr><w:spacing w:after="'+space+'"/></w:pPr></w:style>'
).join("")+'</w:styles>';
function crc32(buffer){
  let crc=0xffffffff;
  for(const byte of buffer){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^(0xedb88320&-(crc&1));
  }
  return (crc^0xffffffff)>>>0;
}
function zip(files){
  const local=[],central=[];let offset=0;
  for(const {name,data} of files){
    const raw=Buffer.isBuffer(data)?data:Buffer.from(data,"utf8");
    const nameBuffer=Buffer.from(name,"utf8");
    const packed=zlib.deflateRawSync(raw,{level:6});
    const crc=crc32(raw);
    const localHeader=Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50,0);
    localHeader.writeUInt16LE(20,4);localHeader.writeUInt16LE(0,6);
    localHeader.writeUInt16LE(8,8);
    localHeader.writeUInt32LE(crc,14);
    localHeader.writeUInt32LE(packed.length,18);
    localHeader.writeUInt32LE(raw.length,22);
    localHeader.writeUInt16LE(nameBuffer.length,26);
    local.push(localHeader,nameBuffer,packed);
    const centralHeader=Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50,0);
    centralHeader.writeUInt16LE(20,4);centralHeader.writeUInt16LE(20,6);
    centralHeader.writeUInt16LE(8,10);
    centralHeader.writeUInt32LE(crc,16);
    centralHeader.writeUInt32LE(packed.length,20);
    centralHeader.writeUInt32LE(raw.length,24);
    centralHeader.writeUInt16LE(nameBuffer.length,28);
    centralHeader.writeUInt32LE(offset,42);
    central.push(centralHeader,nameBuffer);
    offset+=localHeader.length+nameBuffer.length+packed.length;
  }
  const centralSize=central.reduce((n,b)=>n+b.length,0);
  const eocd=Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50,0);
  eocd.writeUInt16LE(files.length,8);eocd.writeUInt16LE(files.length,10);
  eocd.writeUInt32LE(centralSize,12);eocd.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,eocd]);
}
async function buildManagementDocx({
  title,description,branch,period,generated,generatedBy,
  rows=[],columns=[],sections=[],charts=[],dashboardCards=[],primarySectionName="Business Narrative",reportBasisNote,metrics=[],metadata=[]
}={}){
  const landscape=Boolean(reportBasisNote)||[columns,...sections.map(s=>s.columns||[])].some(c=>c.length>5);
  const body=[];
  body.push(p("CHALIN03  |  SPARE PARTS", "ReportBrand"));
  body.push(p(title,"CoverTitle"));
  body.push(p(description||"A review of original store records.","CoverSubtitle"));
  const meta=[["Store",branch||"Selected store"],["Period",period||"Current snapshot"],["Prepared by",generatedBy||"Authorised CHALIN03 user"],["Generated",generated||new Date().toISOString()],...metadata];
  const pairs=[];for(let i=0;i<meta.length;i+=2){const a=meta[i],b=meta[i+1]||["",""];pairs.push({cells:[{value:a[0],bold:true},{value:a[1]},{value:b[0],bold:true},{value:b[1]}]});}
  body.push(print.gridTable(pairs,{landscape,weights:[1,2,1,2],headerCount:0}));
  if(dashboardCards.length)body.push(table([
    {key:"name",label:"Management indicator"},
    {key:"value",label:"Recorded value"},
    {key:"note",label:"Accounting context"}
  ],dashboardCards.map(card=>({name:card.label,value:card.value,note:card.note||""})),landscape));
  body.push(p("Accounting basis","Heading1"));
  body.push(p(reportBasisNote||"Completed invoices are sale-date values. At-sale collections and later debt repayments use different events. Open debts, supplier balances and stock are current snapshots. Recorded receipts are not verified bank balances. Historical gross margin is not statutory net profit.","BodyNote"));
  const files=[];
  const imageRelationships=[];
  for(const [index,chart] of charts.slice(0,7).entries()){
    const id=index+1,relationship="rId"+(id+2);
    if(index===0)body.push(p("Analysis charts","Heading1"));
    body.push(picture(id,relationship,chart.title));

    files.push({name:"word/media/chart"+id+".png",data:await renderBusinessChartPng(chart)});
    imageRelationships.push('<Relationship Id="'+relationship+
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image"'+
      ' Target="media/chart'+id+'.png"/>');
  }
  body.push(p("Detailed records and reconciliations","Heading1"));
  const all=[...(metrics.length&&!sections.some(section=>section.name==="Financial and count totals")?[{name:"Recorded financial and control indicators",columns:[{key:"label",label:"Indicator",weight:2},{key:"value",label:"Recorded value"}],rows:metrics.map(([label,value])=>({label,value}))}]:[]),{name:primarySectionName,columns,rows},...sections];
  for(const section of all){
    body.push(p((section.name===primarySectionName?"Management interpretation — ":"")+section.name+"  /  "+(section.rows||[]).length+" records","Heading1"));
    if(section.columns?.length)body.push(table(section.columns,section.rows||[],landscape));
    else body.push(p("No matching source records.","BodyNote"));
  }
  body.push(p("Prepared from read-only selected store evidence. Investigation flags are not proof of fraud. An accountant must validate any statutory financial conclusion.","BodyNote"));
  body.push(print.sectionProperties(landscape));
  const document='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'+
    ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'+
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"'+
    ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'+
    ' xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>'+
    body.join("")+'</w:body></w:document>';
  const contentTypes='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    '<Default Extension="png" ContentType="image/png"/>'+
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'+
    print.footerType+'</Types>';
  const rootRelationships='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  const wordRelationships='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'+
    imageRelationships.join("")+print.footerRel+'</Relationships>';
  return zip([
    {name:"[Content_Types].xml",data:contentTypes},
    {name:"_rels/.rels",data:rootRelationships},
    {name:"word/document.xml",data:document},
    {name:"word/styles.xml",data:STYLES},
    {name:"word/footer1.xml",data:print.footerXml},
    {name:"word/_rels/document.xml.rels",data:wordRelationships},
    ...files
  ]);
}
module.exports={buildManagementDocx,esc,zip};
