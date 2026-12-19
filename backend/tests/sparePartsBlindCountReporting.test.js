"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PassThrough}=require("node:stream");
const {once}=require("node:events");
const zlib=require("node:zlib");
const ExcelJS=require("../services/excelJsCompat");
const {analyzeLines,analyzeLine,buildCountReport,exportCount,validInt}=require("../services/sparePartsBlindCountAnalysis");

const session={id:17,branch_id:7,branch_code:"TEST",branch_name:"Synthetic Store",title:"December count",status:"reviewed",created_by:11,submitted_by:12,reviewed_by:13,
  created_at:"2026-12-16T09:00:00Z",submitted_at:"2026-12-16T11:00:00Z",reviewed_at:"2026-12-16T12:00:00Z",
  created_by_name:"Count operator",submitted_by_name:"Audit submitter",reviewed_by_name:"Independent reviewer",review_notes:"Checked inventory evidence and requested follow-up."};
const base={product_name:"Item",barcode:"00012",product_size:"Standard",category:"Filters",expected_qty:10,unit_cost:100.25,unit_price:150.5,system_qty_at_submit:10};
const item=(id,overrides)=>({...base,product_id:id,...overrides});
const rows=[
  item(1,{product_name:"Hydraulic filter",counted_qty:7}),
  item(2,{product_name:"Oil filter",counted_qty:13,system_qty_at_submit:12}),
  item(3,{product_name:"Seal kit",category:"Seals",counted_qty:0,expected_qty:2,system_qty_at_submit:2,unit_cost:50,unit_price:90}),
  item(4,{product_name:"Uncounted seal",category:"Seals",counted_qty:null}),
  item(5,{product_name:"Washer",category:"Hardware",counted_qty:10}),
  item(6,{product_name:"New accessory",category:"Hardware",expected_qty:0,counted_qty:2,unit_cost:0,unit_price:8,system_qty_at_submit:null}),
];
test("Opening cost valuation, signed and absolute exposures, retail value and coverage reconcile without offsetting shortages",()=>{
  const {summary:s,lines,categories,findings,charts}=analyzeLines(rows);
  assert.equal(s.products,6);
  assert.equal(s.counted,5);
  assert.equal(s.uncounted,1);
  assert.equal(s.expected_units,32);
  assert.equal(s.counted_units,32);
  assert.equal(s.shortage_units,5);
  assert.equal(s.excess_units,5);
  assert.equal(s.net_variance_units,0);
  assert.equal(s.absolute_variance_units,10);
  assert.equal(s.shortage_cost,400.75);
  assert.equal(s.excess_cost,300.75);
  assert.equal(s.net_variance_cost,-100);
  assert.equal(s.absolute_variance_cost,701.50);
  assert.equal(s.opening_counted_cost,3107.50);
  assert.equal(s.physical_counted_cost,3007.50);
  assert.equal(s.uncounted_opening_cost,1002.50);
  assert.equal(s.shortage_retail,631.5);
  assert.equal(s.excess_retail,467.5);
  assert.equal(s.net_variance_retail,-164);
  assert.equal(s.coverage_pct,83.33);
  assert.equal(s.match_pct,20);
  assert.equal(s.changed_during_count,1);
  assert.equal(s.missing_submit_snapshot,1);
  assert.equal(s.discrepancies_without_cost,1);
  assert.equal(s.stable_shortage_cost,400.75);
  assert.equal(s.stable_discrepancies,2);
  assert.equal(s.submission_net_units,-4);
  assert.equal(lines[1].variance,3);
  assert.equal(lines[1].variance_at_submit,1);
  assert.equal(lines[1].variance_cost_at_submit,100.25);
  assert.equal(lines[2].actual,0);
  assert.equal(lines[3].actual,null);
  assert.equal(lines[3].net_variance_cost,null);
  assert.equal(lines[5].difference_pct,null);
  assert.equal(lines[5].variance_at_submit,null);
  assert.equal(categories.reduce((sum,row)=>sum+row.net_variance_cost,0),s.net_variance_cost);
  assert.equal(charts.length,6);
  assert.deepEqual(charts[1].points.map(p=>p.value),[400.75,300.75]);
  assert.ok(findings.every(x=>x.explanation&&x.action));
});
test("Blank sessions and zero opening stock cannot produce fabricated rates or shortages",()=>{
  const {summary:s}=analyzeLines([item(1,{counted_qty:null})]);
  assert.equal(s.coverage_pct,0);
  assert.equal(s.match_pct,null);
  assert.equal(s.shortage_cost,0);
  assert.equal(s.absolute_variance_cost_pct,null);
  assert.equal(s.submission_net_cost,null);
  assert.equal(analyzeLine(item(3,{expected_qty:0,counted_qty:0})).difference_pct,0);
  assert.equal(validInt(false),false);
  assert.equal(validInt(" "),false);
  assert.equal(validInt("12"),true);
});
test("Reports separate the confirmed status, source evidence, actionable findings and chart data",()=>{
  for(const format of ["pdf","docx","xlsx","csv"]){
    const config=buildCountReport(session,rows,format,"Test manager");
    assert.equal(config.dashboardCards.length,8);
    assert.equal(config.charts.length,6);
    assert.equal(config.rows.length,6);
    const ledger=config.sections.find(section=>section.name.startsWith("All items"));
    assert.equal(ledger.rows.length,rows.length);
    assert.ok(["expected","actual","variance","unit_cost","net_variance_cost","status"].every(k=>ledger.columns.some(c=>c.key===k)));
    assert.equal(ledger.rows.find(r=>r.product_id===4).actual,null);
    const confirmation=config.sections.find(section=>section.name==="Count confirmation");
    assert.ok(confirmation.rows.some(row=>row.value==="Independent reviewer"));
    assert.ok(confirmation.rows.some(row=>row.value==="Independently reviewed"));
    assert.match(config.reportBasisNote,/not posted loss, profit/);
    assert.equal(config.sections.find(s=>s.name==="Count Drift Review").rows.length,2);
  }
  const pending=buildCountReport({...session,status:"submitted",reviewed_at:null,reviewed_by_name:null},[],"pdf","Test");
  assert.match(pending.description,/awaiting management review/);
});
test("Reports label manager self-approval honestly in every export format",()=>{
  for(const format of ["pdf","docx","xlsx","csv"]){
    const config=buildCountReport({...session,reviewed_by:session.submitted_by,reviewed_by_name:"Count manager"},rows,format,"Test manager");
    assert.match(config.description,/Manager self-approved \(not independent\)/);
    const confirmation=config.sections.find(section=>section.name==="Count confirmation");
    assert.equal(confirmation.rows.find(row=>row.measure==="Confirmation status").value,"Manager self-approved (not independent)");
    assert.equal(confirmation.rows.find(row=>row.measure==="Reviewed by").value,"Count manager");
    assert.match(config.description,/No stock adjustment posted/);
  }
});
function response(){
  const res=new PassThrough(),chunks=[];
  res.headers={};
  res.setHeader=(key,value)=>{res.headers[key.toLowerCase()]=value};
  res.status=code=>{res.statusCode=code;return res;};
  res.send=value=>{res.end(value);return res;};
  res.on("data",x=>chunks.push(Buffer.from(x)));
  return {res,chunks};
}
async function bytes(format){
  const {res,chunks}=response(),done=once(res,"finish");
  await exportCount(res,session,rows,format,"Test manager");
  await done;
  return {buffer:Buffer.concat(chunks),headers:res.headers};
}
test("Native Excel report preserves signed numeric cost, exact zero, blank counts, and charts",async()=>{
  const {buffer,headers}=await bytes("xlsx");
  assert.match(headers["content-disposition"],/\.xlsx"/);
  const wb=new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const detail=wb.getWorksheet("All items");
  assert.ok(detail.autoFilter);
  assert.equal(detail.getCell("D4").value,0);
  assert.ok(detail.getCell("D5").value===""||detail.getCell("D5").value==null);
  assert.equal(detail.getCell("G2").value,-300.75);
  assert.equal(detail.getCell("G3").value,300.75);
  assert.match(detail.getCell("G2").numFmt,/0\.00/);
  assert.match(detail.getCell("D4").numFmt,/;0$/);
  const charts=wb.getWorksheet("Presentation Charts");
  assert.equal(charts.getImages().length,6);
  assert.equal(charts.pageSetup.fitToPage,false);
  assert.equal(charts.pageSetup.scale,70);
  assert.match(require("./printFixtureUnzip").readPart(buffer,"xl/worksheets/sheet"+charts.id+".xml"),/<rowBreaks count="2" manualBreakCount="2">/);
  assert.equal(wb.getWorksheet("Visual Analysis").state,"hidden");
  assert.ok(wb.getWorksheet("Category analysis"));
  assert.ok(wb.getWorksheet("Not Counted"));
  assert.ok(wb.getWorksheet("Financial and count totals"));
});
function unzipLocal(buffer){
  const parts=new Map();
  for(let p=0;p+30<buffer.length&&buffer.readUInt32LE(p)===0x04034b50;){
    const method=buffer.readUInt16LE(p+8),packed=buffer.readUInt32LE(p+18),length=buffer.readUInt16LE(p+26),extra=buffer.readUInt16LE(p+28);
    const start=p+30+length+extra;
    const name=buffer.subarray(p+30,p+30+length).toString();
    const data=buffer.subarray(start,start+packed);
    parts.set(name,method===8?zlib.inflateRawSync(data):data);
    p=start+packed;
  }
  return parts;
}
test("Word report is genuine DOCX with charts, review evidence and financial analysis",async()=>{
  const {buffer,headers}=await bytes("docx");
  assert.equal(buffer.slice(0,4).toString("hex"),"504b0304");
  assert.match(headers["content-type"],/wordprocessingml/);
  const files=unzipLocal(buffer);
  assert.equal([...files.keys()].filter(name=>name.startsWith("word/media/chart")).length,6);
  const xml=files.get("word/document.xml").toString();
  assert.match(xml,/Independent reviewer/);
  assert.match(xml,/System @ Start/);
  assert.match(xml,/Signed Cost Diff/);
  assert.match(xml,/Business impact and actions/);
  assert.match(xml,/-300\.75/);
  assert.match(xml,/save-time snapshot/);
  assert.match(xml,/w:orient="landscape"/);
});
test("PDF has designed chart pages and all supporting evidence; CSV retains the full ledger",async()=>{
  const {buffer,headers}=await bytes("pdf");
  assert.equal(buffer.slice(0,4).toString(),"%PDF");
  assert.equal(headers["content-type"],"application/pdf");
  assert.ok(buffer.length>16000);
  const pageCount=(buffer.toString("latin1").match(/\/Type \/Page\b/g)||[]).length;
  assert.ok(pageCount>=4 && pageCount<=12, "Compact report must preserve charts and evidence without unnecessary pages: "+pageCount);
  const csv=(await bytes("csv")).buffer.toString();
  assert.match(csv,/SECTION: All items/);
  assert.match(csv,/"Hydraulic filter".*"-300\.75"/);
  assert.match(csv,/"Uncounted seal".*"Not Counted"/);
});

test("Saved physical quantities follow posted net stock movement exactly once, with original evidence retained",()=>{
 const line=analyzeLine(item(11,{expected_qty:15,counted_qty:10,system_qty_at_save:10,system_qty_at_submit:7}));
 assert.deepEqual([line.opening_system,line.raw_physical,line.movement_since_save,line.actual,line.expected,line.variance],[15,10,-3,7,7,0]);
 assert.equal(line.movement_tracked,true);
 const shortage=analyzeLine(item(12,{expected_qty:15,counted_qty:8,system_qty_at_save:10,system_qty_at_submit:7}));
 assert.deepEqual([shortage.actual,shortage.expected,shortage.variance,shortage.shortage_qty],[5,7,-2,2]);
 const returnLine=analyzeLine(item(13,{counted_qty:8,system_qty_at_save:10,system_qty_at_submit:12}));
 assert.deepEqual([returnLine.actual,returnLine.variance],[10,-2]);
 const blank=analyzeLine(item(14,{counted_qty:null,system_qty_at_save:10,system_qty_at_submit:7}));
 assert.equal(blank.actual,null);assert.equal(blank.variance,null);
 const legacy=analyzeLine(item(15,{counted_qty:10,system_qty_at_submit:7}));
 assert.equal(legacy.actual,10);assert.equal(legacy.movement_baseline_missing,true);
 const negative=analyzeLine(item(16,{counted_qty:0,system_qty_at_save:10,system_qty_at_submit:7}));
 assert.equal(negative.actual,-3);assert.equal(negative.negative_adjusted_count,true);
 const s=analyzeLines([line,shortage].map((r,i)=>item(i+1,{expected_qty:15,counted_qty:r.raw_physical,system_qty_at_save:10,system_qty_at_submit:7}))).summary;
 assert.equal(s.shortage_units,2);assert.equal(s.expected_units,14);assert.equal(s.counted_units,12);assert.equal(s.movement_tracked_items,2);
 const cfg=buildCountReport(session,[item(1,{counted_qty:10,system_qty_at_save:10,system_qty_at_submit:7})],"pdf","Fixture");
 const movement=cfg.sections.find(x=>x.name==="Count Drift Review");
 assert.equal(movement.rows[0].raw_physical,10);assert.equal(movement.rows[0].actual,7);
});
