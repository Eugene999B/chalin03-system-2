"use strict";

/** Print presentation only: no data, formulas, totals, sheet order or images are changed. */
const {compactWidth}=require("./compactReportLayout");
const LINE = Object.freeze({style:"thin",color:{argb:"FF8797A8"}});
const HEAD_LINE = Object.freeze({style:"thin",color:{argb:"FF4D647B"}});
const SIDES=["top","right","bottom","left"];
const MAX_PRINT_COLS=16384;
function textOf(cell){
 const v=cell?.value;
 if(v===null||v===undefined)return "";
 if(typeof v==="object"){
  if(v instanceof Date)return "";
  if(Array.isArray(v.richText))return v.richText.map(x=>x.text||"").join("");
  if(typeof v.text==="string")return v.text;
  if(typeof v.result==="string")return v.result;
  return "";
 }
 return typeof v==="string"?v:"";
}
function occupied(cell){return cell.value!==null&&cell.value!==undefined&&cell.value!=="";}
function isMaster(cell){return !cell.isMerged||cell.master===cell;}
function realCells(row){const result=[];row.eachCell({includeEmpty:false},(c,n)=>{if(occupied(c)&&isMaster(c)&&!c.worksheet.getColumn(n).hidden)result.push(c);});return result;}
function colNumber(letter){let n=0;for(const c of String(letter||"").toUpperCase())n=n*26+c.charCodeAt(0)-64;return n;}
function rowNumber(value){return Number(String(value||"").match(/\d+/)?.[0]||0);}
function filterFrom(sheet){const a=sheet.autoFilter;if(!a)return null;const v=typeof a==="string"?a.split(":")[0]:a.from;return typeof v==="string"?rowNumber(v):Number(v?.row)||null;}
function headerLike(row){const cells=realCells(row);if(cells.length<2)return false;return cells.every(c=>typeof c.value==="string"||Array.isArray(c.value?.richText))&&cells.filter(c=>c.font?.bold||c.fill?.pattern==="solid").length>=Math.ceil(cells.length/2);}
function detectHeader(sheet){
 const from=filterFrom(sheet);if(from)return from;
 const titles=String(sheet.pageSetup?.printTitlesRow||sheet.printTitlesRow||"").match(/(\d+)\s*:\s*(\d+)/);
 if(titles&&realCells(sheet.getRow(Number(titles[2]))).length>=2)return Number(titles[2]);
 const frozen=sheet.views?.find(v=>v.state==="frozen"&&Number(v.ySplit)>0);
 if(frozen&&headerLike(sheet.getRow(Number(frozen.ySplit))))return Number(frozen.ySplit);
 for(let i=1;i<=Math.min(sheet.rowCount,20);i++){const row=sheet.getRow(i);if(headerLike(row))return i;}
 const first=sheet.getRow(1);if(realCells(first).length>=2&&realCells(first).every(c=>typeof c.value==="string"))return 1;
 return null;
}
function lineTooLight(side){
 if(!side||!side.style||side.style==="hair")return true;
 const color=side.color?.argb;
 if(!color)return false;
 const n=String(color).slice(-6);
 if(!/^[0-9a-f]{6}$/i.test(n))return false;
 return [0,2,4].map(i=>parseInt(n.slice(i,i+2),16)).every(v=>v>192);
}
function printableBorder(cell,header){
 const border=cell.border||{}, replacement=header?HEAD_LINE:LINE;
 let changed=false;const next={...border};
 for(const side of SIDES){if(lineTooLight(border[side])){next[side]=replacement;changed=true;}}
 if(changed)cell.border=next;
}
function mergedWidth(sheet,cell){
 let width=Number(sheet.getColumn(cell.col).width||sheet.properties?.defaultColWidth||12);
 if(!cell.isMerged)return width;
 // ExcelJS exposes merge ranges as worksheet model strings. No mutation.
 const merge=(sheet.model?.merges||[]).find(x=>String(x).split(":")[0]===cell.address);
 if(!merge)return width;
 const end=colNumber(String(merge).split(":")[1]?.match(/[A-Z]+/)?.[0]);
 for(let c=cell.col+1;c<=end;c++)if(!sheet.getColumn(c).hidden)width+=Number(sheet.getColumn(c).width||12);
 return width;
}
function estimateLines(value,characters){
 let lines=0;
 for(const part of value.split(/\r?\n/)){
  let len=0,count=1;
  for(const word of part.split(/\s+/)){
   if(word.length>characters){if(len){count++;len=0;}count+=Math.floor((word.length-1)/characters);len=word.length%characters||characters;}
   else if(len+word.length+(len?1:0)>characters){count++;len=word.length;}
   else len+=word.length+(len?1:0);
  }
  lines+=count;
 }
 return Math.max(1,lines);
}
function preparePrintWorksheet(sheet,continuations=[]){
 if(!sheet||sheet.state==="hidden"||sheet.state==="veryHidden"||!sheet.rowCount)return;
 const images=sheet.getImages?.()||[];
 const chartOnly=/chart|visual analysis|graph/i.test(sheet.name)&&images.length>0;
 const cover=/executive summary|dashboard|visual analysis|presentation charts/i.test(sheet.name)&&Boolean(sheet.model?.merges?.length||images.length);
 const header=chartOnly||cover?null:detectHeader(sheet);
 const headerCells=header?realCells(sheet.getRow(header)):[];
 // Compact ordinary data registers, not image-based or custom layouts. Keep
 // existing values, merges, colours and number formats. Widths come from
 // meaning rather than the length of each header or an outlier description.
 const compact=Boolean(header&&headerCells.length>=2&&!images.length&&headerCells.every(c=>!c.isMerged));
 if(compact){
  for(const cell of headerCells){
   const col=sheet.getColumn(cell.col),label=textOf(cell);
   const desired=compactWidth(label);
   const existing=Number(col.width||12);
   // Two-column notes and narrative tables need generous text space.
   col.width=headerCells.length<=3?Math.min(86,Math.max(existing,desired)):Math.min(existing,desired);
  }
 }
 const columnCount=Math.min(MAX_PRINT_COLS,sheet.columnCount||sheet.actualColumnCount||1);
 let lastRow=0,lastCol=0;
 // Keep existing merge/chart placement and only format occupied report rows.
 sheet.eachRow({includeEmpty:false},(row,rowIndex)=>{
  const cells=realCells(row);
  if(!cells.length)return;
  lastRow=Math.max(lastRow,rowIndex);
  lastCol=Math.max(lastCol,...cells.map(c=>c.col));
  const tableRow=header!==null&&rowIndex>=header&&cells.length>=2&&!chartOnly;
  const rowEnd=tableRow?Math.min(columnCount,Math.max(...cells.map(c=>c.col),headerCells.at(-1)?.col||1)):0;
  if(tableRow){
   const rowStart=Math.min(cells[0].col,headerCells[0]?.col||1);
   for(let c=rowStart;c<=rowEnd;c++){if(sheet.getColumn(c).hidden)continue;const cell=row.getCell(c);if(!cell.isMerged)printableBorder(cell,rowIndex===header);}
  }
  let required=0;
  for(const cell of cells){
   const text=textOf(cell);if(!text){
    if(compact&&tableRow&&typeof cell.value==="number"){
     cell.font={...cell.font,name:"Calibri",size:9.5};
     cell.alignment={...cell.alignment,vertical:"middle",horizontal:"right",wrapText:false,shrinkToFit:true};
     required=Math.max(required,14);
    }
    continue;
   }
   if(compact&&tableRow){
    cell.font={...cell.font,name:"Calibri",size:rowIndex===header?9.5:9.5};
    cell.alignment={...cell.alignment,indent:0};
   }
   const size=Number(cell.font?.size||10),width=mergedWidth(sheet,cell);
   const chars=Math.max(4,Math.floor((width-1)*11/Math.max(8,size)*1.02));
   const needsWrap=cell.alignment?.wrapText||text.includes("\n")||text.length>chars;
   // Preserve explicitly shrink-to-fit designs such as dashboard KPI cards;
   // table evidence and long notes should wrap instead of clipping.
   if((tableRow||cell.alignment?.wrapText)&&needsWrap&&!cell.alignment?.shrinkToFit){
    cell.alignment={...cell.alignment,vertical:"middle",wrapText:true};
    const measured=estimateLines(text,chars)*(size+2)+3;
    required=Math.max(required,measured);
    if(measured>(compact?115:409)&&!sheet[CONTINUATION])continuations.push({sheet:sheet.name,cell:cell.address,text});
   }else if(tableRow)required=Math.max(required,size+4);
  }
  if(compact&&tableRow){
   row.height=Math.min(115,Math.max(rowIndex===header?22:15,Math.ceil(required)));
  }else if(required>Number(row.height||sheet.properties?.defaultRowHeight||15))row.height=Math.min(409,Math.ceil(required));
 });
 // Existing image/chart and merged ranges are part of the actual print area.
 for(const image of images){const r=image.range||{};if(r.br){lastRow=Math.max(lastRow,Math.ceil(Number(r.br.row||0))+1);lastCol=Math.max(lastCol,Math.ceil(Number(r.br.col||0))+1);}}
 for(const merge of sheet.model?.merges||[]){const end=String(merge).split(":")[1];if(end){lastRow=Math.max(lastRow,rowNumber(end));lastCol=Math.max(lastCol,colNumber(end.match(/[A-Z]+/)?.[0]));}}
 if(!lastRow||!lastCol)return;
 const old=sheet.pageSetup||{};
 const prev=String(old.printArea||"").match(/(?:\$?([A-Z]+)\$?(\d+)):(?:\$?([A-Z]+)\$?(\d+))/i);
 if(prev){lastRow=Math.max(lastRow,Number(prev[4]));lastCol=Math.max(lastCol,colNumber(prev[3]));}
 let width=0,visibleCols=0;
 for(let c=1;c<=lastCol;c++){const col=sheet.getColumn(c);if(!col.hidden){width+=Number(col.width||sheet.properties?.defaultColWidth||12);visibleCols++;}}
 const orientation=cover&&old.orientation?old.orientation:visibleCols>=7||width>100||old.orientation==="landscape"?"landscape":"portrait";
 // A4 printable width ~ 145 Excel character units landscape / 100 portrait.
 // Keep very wide tables on readable horizontal pages rather than compressing
 // all columns to tiny, illegible type. Repeat source identifier on every band.
 const fitToWidth=cover||chartOnly||visibleCols<=14?1:Math.max(1,Math.ceil(width/(orientation==="landscape"?157:100)));
 const margins={left:0.28,right:0.28,top:0.42,bottom:0.42,header:0.16,footer:0.17};
 sheet.pageSetup={...old,paperSize:9,orientation,fitToPage:true,fitToWidth,fitToHeight:0,
  margins,scale:undefined,horizontalDpi:300,verticalDpi:300,horizontalCentered:true,verticalCentered:false,showGridLines:false,blackAndWhite:false,draft:false,
  pageOrder:"downThenOver",printArea:"A1:"+sheet.getColumn(lastCol).letter+lastRow};
 if(chartOnly&&old.fitToPage===false&&old.scale){
  sheet.pageSetup.fitToPage=false;sheet.pageSetup.scale=old.scale;
  delete sheet.pageSetup.fitToWidth;delete sheet.pageSetup.fitToHeight;
 }
 if(cover){delete sheet.pageSetup.printTitlesRow;delete sheet.pageSetup.printTitlesColumn;}
 if(header){
  const previous=String(old.printTitlesRow||sheet.printTitlesRow||"").match(/^(\d+):(\d+)$/);
  // Genuine header only; do not repeat many decorative/report cover rows.
  sheet.pageSetup.printTitlesRow=previous&&Number(previous[2])-Number(previous[1])<=2?previous[0]:header+":"+header;
  if(fitToWidth>1&&visibleCols>2&&!sheet.getColumn(1).hidden)sheet.pageSetup.printTitlesColumn=old.printTitlesColumn||"A:A";
 }
 sheet.views=(sheet.views||[]).map(v=>({...v,showGridLines:false}));
 if(cover&&/executive summary/i.test(sheet.name)){
  const total=Array.from({length:lastRow},(_,i)=>Number(sheet.findRow(i+1)?.height||sheet.properties.defaultRowHeight||15)).reduce((a,b)=>a+b,0);
  if(total<650)sheet.pageSetup.fitToHeight=1;
 }
 if(!sheet.headerFooter.oddFooter)sheet.headerFooter.oddFooter="&LCHALIN03&C"+String(sheet.name).replace(/&/g,"&&").slice(0,45)+"&RPage &P of &N";
}
const CONTINUATION=Symbol("PRINT_TEXT_CONTINUATION");
function splitText(text,max=400){
 const out=[];let remaining=text;
 while(remaining.length>max){let boundary=remaining.lastIndexOf(" ",max);if(boundary<max/2)boundary=max;out.push(remaining.slice(0,boundary));remaining=remaining.slice(boundary).trimStart();}
 if(remaining)out.push(remaining);return out;
}
function preparePrintWorkbook(workbook){
 const previous=(workbook.worksheets||[]).find(s=>s[CONTINUATION]);if(previous)workbook.removeWorksheet(previous.id);
 const continuations=[];
 for(const sheet of workbook.worksheets||[])preparePrintWorksheet(sheet,continuations);
 if(!continuations.length)return;
 let name="Print Text Continuations",n=2;while(workbook.getWorksheet(name))name="Print Text Continuations "+n++;
 const sheet=workbook.addWorksheet(name);sheet[CONTINUATION]=true;
 sheet.columns=[{header:"Original worksheet",key:"sheet",width:30},{header:"Source cell",key:"cell",width:14},{header:"Part",key:"part",width:10},{header:"Complete long text (print continuation only)",key:"text",width:80}];
 sheet.getRow(1).font={bold:true,color:{argb:"FFFFFFFF"},size:11};
 sheet.getRow(1).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF173B68"}};
 for(const item of continuations){const parts=splitText(item.text);parts.forEach((value,i)=>sheet.addRow({sheet:item.sheet,cell:item.cell,part:(i+1)+"/"+parts.length,text:value}));}
 sheet.views=[{state:"frozen",ySplit:1}];preparePrintWorksheet(sheet);
}
module.exports={preparePrintWorkbook,preparePrintWorksheet};
