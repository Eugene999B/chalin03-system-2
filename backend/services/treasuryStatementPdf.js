"use strict";
const PDFDocument=require("pdfkit");
const clean=v=>String(v??"").replace(/[\u0000-\u001f\u007f]/g," ").trim();
const fmt=v=>Number(v).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
function sendTreasuryStatementPdf(res,{report:r,kind,branch,generatedBy}){
 const rows=r.rows.filter(x=>x.status!=="voided");
 if(rows.length>1000)return res.status(422).json({message:"Choose a shorter date range for the PDF (1,000 transactions maximum), or export Excel."});
 const a=r.account,display=kind==="bank"?"Bank":"MoMo",doc=new PDFDocument({size:"A4",layout:"landscape",margin:34,bufferPages:true,info:{Title:"CHALIN03 "+display+" Statement",Author:"CHALIN03"}});
 const filename="CHALIN03-"+kind+"-statement-"+r.period.from+"-"+r.period.to+".pdf";
 res.set({"Content-Type":"application/pdf","Content-Disposition":'attachment; filename="'+filename+'"',"Cache-Control":"private,no-store"});
 doc.pipe(res);
 const navy="#153849",teal="#087C79",ink="#172D3A",muted="#536B78",border="#D7E2E8",left=34,right=doc.page.width-34,w=right-left;
 const columns=[["date","Date / time",96],["details","Reference / transaction details",w-580],["credit","Credit",81],["debit","Debit",81],["fees","Fees",66],["before","Before",90],["balance","After",90],["status","Review",76]];
 const totalWidth=columns.reduce((n,c)=>n+c[2],0);
 let y=0;
 function line(text,x,yy,width,opts={}){doc.text(clean(text),x,yy,{width,lineBreak:false,ellipsis:true,...opts});}
 function pageHeader(first){
  doc.rect(left,34,5,52).fill(teal);doc.fillColor(navy).font("Helvetica-Bold").fontSize(20);line("CHALIN03 "+display+" Statement",left+15,36,w-30);
  doc.font("Helvetica").fontSize(9).fillColor(muted);line("INTERNAL FINANCIAL REGISTER  /  GHS  /  NOT PROVIDER-ISSUED",left+15,61,w-30);
  line(branch,right-250,38,250,{align:"right"});line(r.period.from+"  to  "+r.period.to,right-250,54,250,{align:"right"});
  doc.moveTo(left,89).lineTo(right,89).strokeColor(border).stroke();
  if(first){
   doc.font("Helvetica-Bold").fontSize(12).fillColor(ink);line(a.provider+"  |  "+a.account_name+"  |  **** "+a.account_last4,left,100,w);
   doc.font("Helvetica").fontSize(9).fillColor(muted);line("Opening basis: "+a.opening_date+" / "+a.opening_reference,left,118,w);
   const metrics=[["OPENING",r.opening],["CREDITS",r.inflow],["DEBITS",r.outflow],["FEES",r.charges],["CLOSING",r.closing]];
   const gap=8,cw=(w-gap*4)/5;
   metrics.forEach(([label,value],i)=>{const x=left+i*(cw+gap);doc.roundedRect(x,138,cw,51,6).fill(i===4?navy:"#F0F5F7");doc.font("Helvetica").fontSize(8).fillColor(i===4?"#C9E7E7":muted);line(label,x+9,147,cw-18);doc.font("Helvetica-Bold").fontSize(12).fillColor(i===4?"#FFFFFF":ink);line(fmt(value),x+9,161,cw-18);});
   doc.font("Helvetica").fontSize(9).fillColor(muted);line("Verified: "+r.verified+"  |  Pending: "+r.pending+"  |  Voids excluded: "+r.voided+"  |  Balance differences: "+(r.variance_count||0),left,199,w);
   y=218;
  }else{
   doc.font("Helvetica").fontSize(10).fillColor(ink);line(a.provider+"  |  "+a.account_name+"  |  **** "+a.account_last4,left,101,w);y=121;
  }
  tableHeader();
 }
 function tableHeader(){doc.rect(left,y,totalWidth,24).fill(navy);let x=left;for(const [key,label,width] of columns){doc.font("Helvetica-Bold").fontSize(8.5).fillColor("#FFFFFF");line(label,x+6,y+7,width-12,{align:["credit","debit","fees","before","balance"].includes(key)?"right":"left"});x+=width;}y+=24;}
 function ensure(height){if(y+height>doc.page.height-60){doc.addPage();pageHeader(false);}}
 function row(values,index){
  doc.font("Helvetica").fontSize(8.5);
  const cells=[values.date,values.details,values.credit,values.debit,values.fees,values.before,values.balance,values.status];
  const heights=columns.map((c,i)=>{doc.font(c[0]==="balance"?"Helvetica-Bold":"Helvetica");return doc.heightOfString(clean(cells[i]),{width:c[2]-12,lineGap:1});});
  const height=Math.max(30,...heights.map(h=>h+12));ensure(height);
  if(index%2===0)doc.rect(left,y,totalWidth,height).fill("#F3F7F8");
  let x=left;for(let i=0;i<columns.length;i++){const [key,,width]=columns[i];doc.font(key==="balance"?"Helvetica-Bold":"Helvetica").fontSize(8.5).fillColor(key==="status"&&values.status==="recorded"?"#8A5500":ink).text(clean(cells[i]),x+6,y+6,{width:width-12,lineGap:1,align:["credit","debit","fees","before","balance"].includes(key)?"right":"left"});x+=width;}
  doc.moveTo(left,y+height).lineTo(right,y+height).strokeColor(border).lineWidth(.4).stroke();y+=height;
 }
 pageHeader(true);
 row({date:r.period.from,details:"Opening balance",credit:"",debit:"",fees:"",before:"",balance:fmt(r.opening),status:""},0);
 rows.forEach((m,i)=>{
 const details=[m.reference+" | "+m.transaction_type.replaceAll("_"," "),m.provider_transaction_id&&"ID: "+m.provider_transaction_id,m.provider_reference&&"REF: "+m.provider_reference,m.value_date&&"Value: "+String(m.value_date).slice(0,10),m.sender_name&&"From: "+m.sender_name+(m.sender_suffix?" / ****"+m.sender_suffix:""),m.recipient_name&&"To: "+m.recipient_name+(m.recipient_suffix?" / ****"+m.recipient_suffix:""),m.counterparty,m.narration,m.channel&&"Channel: "+m.channel,m.provider_balance_before!=null&&"Provider before: "+fmt(m.provider_balance_before),m.provider_balance_after!=null&&"Provider after: "+fmt(m.provider_balance_after),m.before_variance!=null&&m.before_variance!=="0.00"&&"Before variance: "+fmt(m.before_variance),m.after_variance!=null&&m.after_variance!=="0.00"&&"After variance: "+fmt(m.after_variance)].filter(Boolean).join(" | ");
 row({date:m.transaction_date+" "+(m.transaction_time||"(time unknown)"),details,credit:fmt(m.credit),debit:fmt(m.debit),fees:fmt(m.fee),before:fmt(m.balance_before),balance:fmt(m.balance),status:m.status},i+1);
 });
 row({date:r.period.to,details:"Closing balance / period totals",credit:fmt(r.inflow),debit:fmt(r.outflow),fees:fmt(r.charges),before:"",balance:fmt(r.closing),status:""},rows.length+1);
 ensure(48);doc.font("Helvetica").fontSize(8.5).fillColor(muted).text("This is a CHALIN03 internal statement, not an original bank or mobile money statement. Pending entries are included; verify against provider evidence. Unknown same-day times have an estimated order. No automatic cash, sales or expense posting.",left,y+10,{width:w});
 const range=doc.bufferedPageRange();for(let i=range.start;i<range.start+range.count;i++){doc.switchToPage(i);const bottom=doc.page.height-39;doc.moveTo(left,bottom-7).lineTo(right,bottom-7).strokeColor(border).stroke();doc.font("Helvetica").fontSize(8).fillColor(muted);line("Prepared by "+generatedBy+"  |  "+new Date().toISOString().slice(0,16).replace("T"," ")+" UTC",left,bottom,w-100);line("Page "+(i-range.start+1)+" of "+range.count,right-95,bottom,95,{align:"right"});}
 doc.end();
}
module.exports={sendTreasuryStatementPdf};
