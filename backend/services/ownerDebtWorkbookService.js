"use strict";
const ExcelJS=require("./excelJsCompat");
const navy="15354B",teal="087E84",pale="EAF4F5",grey="E8EDF2",white="FFFFFF";
const fill=argb=>({type:"pattern",pattern:"solid",fgColor:{argb:"FF"+argb}});
const moneyFmt='"GHS " #,##0.00;[Red]("GHS " #,##0.00);"-"';
function safe(v){if(typeof v==="number"&&Number.isFinite(v))return v;return String(v??"").replace(/[\u0000-\u001f\u007f]/g," ").slice(0,32000);}
function banner(sheet,row,last,text,color=navy){sheet.mergeCells(row,1,row,last);const c=sheet.getCell(row,1);c.value=text;c.fill=fill(color);c.font={name:"Calibri",bold:true,color:{argb:"FFFFFFFF"},size:row===1?18:11};c.alignment={vertical:"middle",wrapText:true};sheet.getRow(row).height=row===1?36:25;}
function header(row){row.height=34;row.eachCell({includeEmpty:true},c=>{c.fill=fill(navy);c.font={name:"Calibri",bold:true,color:{argb:"FFFFFFFF"},size:11};c.alignment={vertical:"middle",wrapText:true};});}
function band(row,i){row.height=26;row.eachCell({includeEmpty:true},c=>{c.fill=fill(i%2?pale:white);c.font={name:"Calibri",size:11,color:{argb:"FF15354B"}};c.alignment={vertical:"middle",wrapText:true};c.border={bottom:{style:"hair",color:{argb:"FFD9E3EA"}}};});}
function isMoney(key){return /^(amount|amount_owed|amount_paid|balance|current_balance|all_time_owed|all_time_paid|period_debt|period_payments|overdue_balance|undated_balance|reconciliation_difference)$/.test(key);}
async function buildOwnerDebtWorkbook(r,groups,{view="all",store="",preparedBy=""}={}){
 const book=new ExcelJS.Workbook();book.creator="CHALIN03";book.created=new Date();
 const summary=book.addWorksheet("Overview",{views:[{state:"frozen",ySplit:4}],pageSetup:{orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0}});
 summary.columns=Array.from({length:6},()=>({width:23}));
 banner(summary,1,6,"CHALIN03  /  OWNER DEBT");
 summary.mergeCells("A2:F2");summary.getCell("A2").value="Mr Charles Agyapong | "+store;summary.getCell("A2").font={name:"Calibri",bold:true,size:14,color:{argb:"FF15354B"}};summary.getRow(2).height=26;
 summary.mergeCells("A3:F3");summary.getCell("A3").value="Period: "+(r.from||"Earliest available")+" — "+(r.to||"Latest available")+" | Balances as of "+r.as_of;summary.getRow(3).height=24;
 banner(summary,4,6,"01  /  FINANCIAL OVERVIEW",teal);
 const tiles=[["Outstanding now",r.totals.current_balance],["Lifetime debt",r.totals.all_time_owed],["Lifetime recorded paid",r.totals.all_time_paid],["Period payments",r.totals.period_payments],["New debt in period",r.totals.period_debt],["Overdue now",r.totals.overdue_balance]];
 tiles.forEach(([label,value],i)=>{const col=(i%3)*2+1,row=5+Math.floor(i/3)*3;summary.mergeCells(row,col,row,col+1);summary.mergeCells(row+1,col,row+1,col+1);const h=summary.getCell(row,col),v=summary.getCell(row+1,col);h.value=label;h.fill=fill(grey);h.font={bold:true,color:{argb:"FF15354B"}};v.value=value;v.numFmt=moneyFmt;v.font={name:"Calibri",size:18,bold:true,color:{argb:"FF087E84"}};v.fill=fill(pale);summary.getRow(row).height=22;summary.getRow(row+1).height=34;});
 banner(summary,11,6,"02  /  SITE & RECONCILIATION INDICATORS",teal);
 const indicators=[["Assigned sites",r.rows.length],["Open debt receipts",r.totals.open_receipts],["Overdue receipts",r.totals.overdue_count],["Payment allocations",r.totals.payment_allocations],["Recorded balance difference (GHS)",r.totals.reconciliation_difference]];
 indicators.forEach(([label,value],i)=>{const row=12+i;summary.mergeCells(row,1,row,3);summary.mergeCells(row,4,row,6);summary.getCell(row,1).value=label;summary.getCell(row,4).value=value;if(i===4)summary.getCell(row,4).numFmt=moneyFmt;band(summary.getRow(row),i);});
 banner(summary,18,6,"03  /  REPORT NOTES",teal);
 const notes=["Date filters apply independently to debt creation and payment dates.","Lifetime paid and current balances are recorded figures as of the report date, not historical closing balances.","A payment split across receipts appears as separate allocations; monetary amounts are summed once.","Prepared by: "+safe(preparedBy),"Selected export: "+view];
 notes.forEach((note,i)=>{const row=19+i;summary.mergeCells(row,1,row,6);const c=summary.getCell(row,1);c.value=note;c.alignment={wrapText:true,vertical:"middle"};summary.getRow(row).height=32;});
 for(const group of groups){const sheet=book.addWorksheet(group.name.slice(0,31),{views:[{state:"frozen",ySplit:4}],pageSetup:{orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0}});const cols=group.columns;sheet.columns=cols.map(c=>({width:Math.max(16,Math.min(42,Math.max(c.label.length+3,(c.width||1)*12)))}));banner(sheet,1,cols.length,"CHALIN03 | "+group.name);sheet.mergeCells(2,1,2,cols.length);sheet.getCell(2,1).value="Owner: Mr Charles Agyapong | "+(r.from||"Earliest")+" to "+(r.to||"Latest");sheet.getRow(2).height=25;sheet.getRow(2).alignment={wrapText:true};sheet.getRow(4).values=cols.map(c=>c.label);header(sheet.getRow(4));for(const [i,data] of group.rows.entries()){const row=sheet.addRow(cols.map(c=>safe(data[c.key])));band(row,i);cols.forEach((c,j)=>{if(isMoney(c.key))row.getCell(j+1).numFmt=moneyFmt;});if(cols.some(c=>c.key==="notes"&&String(data.notes||"").length>35))row.height=42;}
 if(group.rows.length)sheet.autoFilter={from:{row:4,column:1},to:{row:4+group.rows.length,column:cols.length}};
 if(["Payment History","Payments by Date","Payments by Recorder","Payments by Method","Current Debt Aging","Site Summary"].includes(group.name)){const row=sheet.addRow(cols.map((c,i)=>i===0?"TOTAL":isMoney(c.key)?Math.round(group.rows.reduce((sum,x)=>sum+Number(x[c.key]||0),0)*100)/100:c.key==="count"?group.rows.reduce((sum,x)=>sum+Number(x.count||0),0):""));header(row);cols.forEach((c,j)=>{if(isMoney(c.key))row.getCell(j+1).numFmt=moneyFmt;});}
 }
 return Buffer.from(await book.xlsx.writeBuffer());
}
module.exports={buildOwnerDebtWorkbook};
