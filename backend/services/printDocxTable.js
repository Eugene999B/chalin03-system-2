"use strict";
const xml=v=>String(v??"").replace(/[^\x09\x0a\x0d\x20-\uD7FF\uE000-\uFFFD]/g," ").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;").replaceAll("'","&apos;");
const PAGE={portrait:{w:11906,h:16838},landscape:{w:16838,h:11906}};
const MARGIN=850;
const pageWidth=landscape=>(landscape?PAGE.landscape.w:PAGE.portrait.w)-2*MARGIN;
function run(value,{bold=false,color="20364B",size=10}={}){
 const lines=String(value??"").split(/\r?\n/);
 return '<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>'+(bold?'<w:b/>':'')+'<w:color w:val="'+color+'"/><w:sz w:val="'+Math.round(size*2)+'"/></w:rPr>'+lines.map((line,i)=>(i?'<w:br/>':'')+'<w:t xml:space="preserve">'+xml(line)+'</w:t>').join("")+'</w:r>';
}
function paragraph(value,{heading=0,bold=false,align="left",keep=false,size,after=100,breakBefore=false,color}={}){
 return '<w:p><w:pPr>'+(heading?'<w:keepNext/><w:keepLines/><w:outlineLvl w:val="'+Math.max(0,heading-1)+'"/>':'')+(keep?'<w:keepNext/>':'')+(breakBefore?'<w:pageBreakBefore/>':'')+'<w:spacing w:before="'+(heading===1?140:heading?90:0)+'" w:after="'+after+'" w:line="276" w:lineRule="auto"/><w:jc w:val="'+align+'"/></w:pPr>'+run(value,{bold:bold||heading>0,size:size||(heading===1?19:heading?13:10),color:color||(heading?"173B68":"20364B")})+'</w:p>';
}
function sectionProperties(landscape,footer=true){
 const d=landscape?PAGE.landscape:PAGE.portrait;
 return '<w:sectPr>'+(footer?'<w:footerReference w:type="default" r:id="rIdPrintFooter"/>':'')+'<w:pgSz w:w="'+d.w+'" w:h="'+d.h+'"'+(landscape?' w:orient="landscape"':'')+'/><w:pgMar w:top="900" w:bottom="900" w:left="'+MARGIN+'" w:right="'+MARGIN+'" w:header="360" w:footer="360"/></w:sectPr>';
}
const footerXml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="6" w:space="5" w:color="8797A8"/></w:pBdr><w:jc w:val="right"/></w:pPr>'+run("CHALIN03  |  Page ",{size:8,color:"526A7D"})+'<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple>'+run(" of ",{size:8,color:"526A7D"})+'<w:fldSimple w:instr="NUMPAGES"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>';
const footerRel='<Relationship Id="rIdPrintFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>';
const footerType='<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>';
function display(v,col={}){
 if(typeof v!=="number")return String(v??"");
 const fmt=col.numericFormat==="money"?{minimumFractionDigits:2,maximumFractionDigits:2}:col.numericFormat==="quantity"?{maximumFractionDigits:0}:{maximumFractionDigits:6};
 return v.toLocaleString("en-GH",fmt);
}
function columnBands(columns,max=8){
 if(columns.length<=max)return [columns];
 const fixed=columns.slice(0,columns.length>12?2:1),rest=columns.slice(fixed.length),size=max-fixed.length;
 return Array.from({length:Math.ceil(rest.length/size)},(_,i)=>[...fixed,...rest.slice(i*size,(i+1)*size)]);
}
function allocateWidths(weights,width){
 const norm=weights.map(w=>Math.max(0.55,Number(w)||1));const sum=norm.reduce((a,b)=>a+b,0);
 const vals=norm.map(w=>Math.floor(width*w/sum));vals[vals.length-1]+=width-vals.reduce((a,b)=>a+b,0);return vals;
}
function gridTable(rows,{landscape=false,weights,headerCount=1}={}){
 if(!rows.length)return "";
 const totalCols=rows.reduce((max,r)=>Math.max(max,r.cells.reduce((n,c)=>n+Math.max(1,c.span||1),0)),1);
 const width=pageWidth(landscape);
 const widths=allocateWidths(weights?.length===totalCols?weights:Array(totalCols).fill(1),width);
 const borders=["top","left","bottom","right","insideH","insideV"].map(side=>'<w:'+side+' w:val="single" w:sz="7" w:color="8797A8"/>').join("");
 const fontSize=totalCols>=10?8.5:9.5;
 const body=rows.map((row,rowIndex)=>{
  const header=row.header||rowIndex<headerCount,highlight=row.highlight;
  let index=0;
  const cells=row.cells.map(c=>{
   const span=Math.min(totalCols-index,Math.max(1,c.span||1));if(span<1)return "";
   const cellW=widths.slice(index,index+span).reduce((a,b)=>a+b,0);index+=span;
   const shade=header?"173B68":highlight?"E0EAF3":rowIndex%2?"F2F6F9":"FFFFFF";
   return '<w:tc><w:tcPr><w:tcW w:w="'+cellW+'" w:type="dxa"/>'+(span>1?'<w:gridSpan w:val="'+span+'"/>':'')+'<w:shd w:val="clear" w:fill="'+shade+'"/><w:vAlign w:val="center"/></w:tcPr>'+
    '<w:p><w:pPr><w:spacing w:after="0" w:line="264" w:lineRule="auto"/><w:jc w:val="'+(c.numeric?"right":"left")+'"/></w:pPr>'+run(c.value,{bold:header||highlight||c.bold,color:header?"FFFFFF":"20364B",size:fontSize})+'</w:p></w:tc>';
  });
  while(index<totalCols){cells.push('<w:tc><w:tcPr><w:tcW w:w="'+widths[index++]+'" w:type="dxa"/></w:tcPr><w:p/></w:tc>');}
  const exceptionallyLong=row.cells.some(c=>String(c.value??'').length>650);
  return '<w:tr><w:trPr>'+(exceptionallyLong?'':'<w:cantSplit/>')+(header?'<w:tblHeader/>':'')+'</w:trPr>'+cells.join("")+'</w:tr>';
 }).join("");
 return '<w:tbl><w:tblPr><w:tblW w:w="'+width+'" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>'+borders+'</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="85" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'+widths.map(w=>'<w:gridCol w:w="'+w+'"/>').join("")+'</w:tblGrid>'+body+'</w:tbl>'+paragraph("",{size:3,after:70});
}
function printTables(columns,records,{landscape=false,name="",showName=false}={}){
 if(!columns?.length)return "";
 const bands=columnBands(columns,landscape?10:5);
 return bands.map((band,i)=>{
  const weights=band.map(c=>c.weight?Math.max(.8,Math.min(3,Number(c.weight))):/name|description|notes|details|reason|explanation|action|topic|product|customer|receipt|reference/i.test(c.label||c.key)?1.75:1);
  const rows=[{header:true,cells:band.map(c=>({value:c.label}))},...(records||[]).map(row=>({cells:band.map(c=>({value:display(row[c.key],c),numeric:typeof row[c.key]==="number"}))}))];
  if(!records?.length)rows.push({cells:[{value:"No matching records.",span:band.length}]});
  return ((showName||bands.length>1)?paragraph(name+(bands.length>1?" — columns "+(i+1)+" of "+bands.length:""),{heading:2}):"")+gridTable(rows,{landscape,weights});
 }).join("");
}
module.exports={xml,run,paragraph,sectionProperties,footerXml,footerRel,footerType,gridTable,printTables,pageWidth,columnBands};
