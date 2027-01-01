"use strict";
/** PDFKit tables that print with strong physical borders, readable type,
 * repeated column headings, and measured text without ellipsis/truncation. */
function linesFor(doc,value,width){
 const lines=[];
 for(const para of String(value??"").split(/\r?\n/)){
  if(!para){lines.push("");continue;}
  let line="";
  for(const word of para.split(/\s+/)){
   const next=line?line+" "+word:word;
   if(doc.widthOfString(next)<=width){line=next;continue;}
   if(line){lines.push(line);line="";}
   if(doc.widthOfString(word)<=width){line=word;continue;}
   for(const char of Array.from(word)){
    if(line&&doc.widthOfString(line+char)>width){lines.push(line);line=char;}
    else line+=char;
   }
  }
  lines.push(line);
 }
 return lines.length?lines:[""];
}
function drawPrintTable(doc,{headers,records,weights,left=doc.page.margins.left,width=doc.page.width-doc.page.margins.left-doc.page.margins.right,fontSize=8.5,headerFontSize=9,footerSpace=12,onPage,sectionLabel="",aligns=[],emptyText="No matching records."}){
 if(!headers?.length)return;
 const n=headers.length,w=weights?.length===n?weights.map(v=>Math.max(.65,Number(v)||1)):Array(n).fill(1),sum=w.reduce((a,b)=>a+b,0),cols=w.map(v=>v/sum*width);
 const topPad=2.2,bottomPad=2.2,padX=3;
 const bottom=()=>doc.page.height-doc.page.margins.bottom-footerSpace;
 const headerLines=()=>{doc.font("Helvetica-Bold").fontSize(headerFontSize);return headers.map((v,i)=>linesFor(doc,v,Math.max(6,cols[i]-2*padX)));};
 const headerLineH=headerFontSize+1.8;
 const header=headerLines(),headerHeight=Math.max(17,...header.map(l=>l.length*headerLineH+topPad+bottomPad));
 const newPage=()=>{(onPage||(()=>doc.addPage()))();if(sectionLabel){doc.font("Helvetica-Bold").fontSize(10).fillColor("#173B68").text(sectionLabel+" (continued)",left,doc.y,{width});doc.moveDown(.35);}};
 const drawRow=(lines,{headerRow=false,fill="#FFFFFF",height,lineH,font})=>{
  const y=doc.y;
  let x=left;
  doc.lineWidth(.48);
  lines.forEach((value,i)=>{
   doc.rect(x,y,cols[i],height).fillAndStroke(fill,"#A1ADB9");
   doc.font(headerRow?"Helvetica-Bold":"Helvetica").fontSize(font).fillColor(headerRow?"#FFFFFF":"#172B3D");
   value.forEach((line,j)=>{
    const inner=Math.max(6,cols[i]-2*padX),align=headerRow?"left":aligns[i]||"left";
    const offset=align==="right"?Math.max(0,inner-doc.widthOfString(line)):align==="center"?Math.max(0,(inner-doc.widthOfString(line))/2):0;
    doc.text(line,x+padX+offset,y+topPad+j*lineH,{width:inner-offset,lineBreak:false,continued:false});
   });
   x+=cols[i];
  });
  doc.y=y+height;
  doc.x=left;
 };
 const drawHeader=()=>drawRow(header,{headerRow:true,fill:"#173B68",height:headerHeight,lineH:headerLineH,font:headerFontSize});
 if(doc.y+headerHeight+25>bottom())newPage();
 drawHeader();
 if(!records.length){doc.font("Helvetica-Oblique").fontSize(fontSize).fillColor("#526A7D").text(emptyText,left,doc.y+7,{width});doc.moveDown(.6);return;}
 const lineH=fontSize+1.9;
 for(let index=0;index<records.length;index++){
  doc.font("Helvetica").fontSize(fontSize);
  const all=records[index].map((v,i)=>linesFor(doc,v,Math.max(6,cols[i]-2*padX)));
  let offset=0,total=all.reduce((max,ls)=>Math.max(max,ls.length),1);
  const fill=index%2?"#F0F4F8":"#FFFFFF";
  const completeHeight=Math.max(15,total*lineH+topPad+bottomPad);
  const pageCapacity=doc.page.height-doc.page.margins.top-doc.page.margins.bottom-footerSpace-headerHeight-45;
  // Move ordinary rows together. An exceptionally long cell can begin in
  // the available space and continue on the next page without orphaning a header.
  if(doc.y+completeHeight>bottom()&&(completeHeight<=pageCapacity||bottom()-doc.y<Math.max(26,lineH*2+topPad+bottomPad))){newPage();drawHeader();}
  while(offset<total){
   if(bottom()-doc.y<Math.max(15,lineH+topPad+bottomPad)){newPage();drawHeader();}
   const cap=Math.max(1,Math.floor((bottom()-doc.y-topPad-bottomPad)/lineH));
   const count=Math.min(cap,total-offset);
   const height=Math.max(15,count*lineH+topPad+bottomPad);
   drawRow(all.map(lines=>lines.slice(offset,offset+count)),{fill,height,lineH,font:fontSize});
   offset+=count;
   if(offset<total){newPage();drawHeader();}
  }
 }
}
module.exports={drawPrintTable,linesFor};
