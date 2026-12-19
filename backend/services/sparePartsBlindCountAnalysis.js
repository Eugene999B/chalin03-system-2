"use strict";
const {reviewStatus}=require("./sparePartsBlindCountReviewPolicy");
const {projectCount}=require("./sparePartsBlindCountMovement");
const {sendAuditExport}=require("./sparePartsAuditExportService");
const n=v=>Number(v||0);
const money=v=>Math.round((Number(v)||0)*100)/100;
const validInt=v=>(typeof v==="number"||typeof v==="string"&&/^\d+$/.test(v))&&Number.isSafeInteger(Number(v))&&Number(v)>=0&&Number(v)<=1000000000;
const pct=(numerator,denominator)=>denominator>0?money(100*numerator/denominator):null;
const ghs=v=>"GHS "+money(v).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
const number=v=>Number(v||0).toLocaleString("en-GH");
const signed=v=>(v>0?"+":v<0?"-":"")+ghs(Math.abs(v));
function analyzeLine(row){
  const opening=n(row.expected_qty);
  const atSubmit=row.system_qty_at_submit==null?null:n(row.system_qty_at_submit);
  const projection=projectCount(row.counted_qty,row.system_qty_at_save,atSubmit);
  // New saved entries reconcile at submission; historical entries without a
  // save-time snapshot retain the original opening comparison and are flagged.
  const counted=projection.entered!==null;
  const actual=projection.adjusted;
  const expected=projection.tracked?atSubmit:opening;
  const variance=counted?actual-expected:null;
  const shortage=counted?Math.max(-variance,0):null;
  const excess=counted?Math.max(variance,0):null;
  const cost=n(row.unit_cost),retail=n(row.unit_price);
  const movement=atSubmit==null?null:atSubmit-opening;
  const movementFlag=counted&&((movement!==null&&movement!==0)||(projection.movement!==null&&projection.movement!==0));
  const costFlag=cost<=0;
  const priority=!counted?"Not Counted":shortage>0&&money(shortage*cost)>=1000?"High":shortage>0?"Review":excess>0?"Check overage":"Balanced";
  const submissionVariance=counted&&atSubmit!==null?actual-atSubmit:null;
  return {
    product_id:Number(row.product_id),name:row.product_name,barcode:row.barcode||"",
    size:row.product_size||"",category:row.category||"Uncategorised",
    counted,status:counted?(variance<0?"Shortage":variance>0?"Overage":"Matched"):"Not Counted",
    expected,actual,variance,opening_system:opening,raw_physical:projection.entered,
    movement_since_save:projection.movement,system_at_count:row.system_qty_at_save??null,
    counted_at:row.counted_at??null,movement_basis:projection.tracked?"Submission stock":"Opening (legacy)",
    movement_tracked:projection.tracked,movement_baseline_missing:counted&&!projection.tracked,
    negative_adjusted_count:projection.negative,
    opening_cost:money(opening*cost),difference_pct:counted?(expected>0?pct(variance,expected):actual===0?0:null):null,
    shortage_qty:shortage,excess_qty:excess,
    unit_cost:cost,unit_price:retail,
    expected_cost:money(expected*cost), actual_cost:counted?money(actual*cost):null,
    expected_retail:money(expected*retail),actual_retail:counted?money(actual*retail):null,
    shortage_cost:counted?money(shortage*cost):null,
    shortage_retail:counted?money(shortage*retail):null,
    excess_cost:counted?money(excess*cost):null,
    excess_retail:counted?money(excess*retail):null,
    net_variance_cost:counted?money(variance*cost):null,
    absolute_variance_cost:counted?money(Math.abs(variance)*cost):null,
    net_variance_retail:counted?money(variance*retail):null,
    system_at_submit:atSubmit,stock_movement_during_count:movement,movement_flag:movementFlag,
    variance_at_submit:submissionVariance,
    variance_cost_at_submit:submissionVariance===null?null:money(submissionVariance*cost),
    submission_snapshot_missing:counted&&atSubmit===null,
    cost_flag:costFlag,
    risk:projection.negative?"Recount: negative adjusted quantity":movementFlag?"Reconcile movements":counted&&atSubmit===null?"Missing submit snapshot":counted&&costFlag?"Check unit cost":priority,
    notes:!counted?"Not Counted - excluded from stock variance and loss totals":
      shortage>0?"Investigate shortage; not proof of theft":
      excess>0?"Investigate unrecorded receipts, returns or transfers":"No difference",
  };
}
function summarize(lines){
  const counted=lines.filter(x=>x.counted);
  const uncounted=lines.filter(x=>!x.counted);
  const mismatch=counted.filter(x=>x.variance!==0);
  const movement=counted.filter(x=>x.movement_flag);
  const total=(key,selection=lines)=>money(selection.reduce((s,x)=>s+n(x[key]),0));
  const shortageCost=total("shortage_cost"),excessCost=total("excess_cost");
  const comparisonValue=total("expected_cost",counted);
  const openingValue=total("opening_cost",counted);
  const openingUnits=total("expected",counted);
  const comparable=counted.filter(x=>x.system_at_submit!==null);
  const stable=comparable.filter(x=>!x.movement_flag);
  return {
    products:lines.length,counted:counted.length,uncounted:uncounted.length,
    balanced:counted.length-mismatch.length,discrepancies:mismatch.length,
    shortage_items:counted.filter(x=>x.shortage_qty>0).length,
    excess_items:counted.filter(x=>x.excess_qty>0).length,
    coverage_pct:pct(counted.length,lines.length),match_pct:pct(counted.length-mismatch.length,counted.length),
    expected_units:openingUnits,counted_units:total("actual",counted),
    opening_units_all:total("opening_system"),uncounted_opening_units:total("opening_system",uncounted),
    shortage_units:total("shortage_qty"),excess_units:total("excess_qty"),
    net_variance_units:total("variance"),absolute_variance_units:total("shortage_qty")+total("excess_qty"),
    opening_inventory_cost:total("opening_cost"),opening_counted_cost:openingValue,comparison_counted_cost:comparisonValue,
    physical_counted_cost:total("actual_cost",counted),uncounted_opening_cost:total("opening_cost",uncounted),
    shortage_cost:shortageCost,shortage_retail:total("shortage_retail"),
    excess_cost:excessCost,excess_retail:total("excess_retail"),
    net_variance_cost:total("net_variance_cost"),absolute_variance_cost:money(shortageCost+excessCost),
    net_variance_retail:total("net_variance_retail"),
    shortage_cost_pct:pct(shortageCost,comparisonValue),absolute_variance_cost_pct:pct(shortageCost+excessCost,comparisonValue),
    changed_during_count:movement.length,movement_tracked_items:counted.filter(x=>x.movement_tracked).length,movement_baseline_missing:counted.filter(x=>x.movement_baseline_missing).length,negative_adjusted_items:counted.filter(x=>x.negative_adjusted_count).length,missing_submit_snapshot:counted.filter(x=>x.submission_snapshot_missing).length,
    counted_without_cost:counted.filter(x=>x.cost_flag).length,
    discrepancies_without_cost:mismatch.filter(x=>x.cost_flag).length,
    high_priority:counted.filter(x=>x.shortage_cost>=1000).length,
    stable_discrepancies:stable.filter(x=>x.variance!==0).length,
    stable_shortage_cost:total("shortage_cost",stable),stable_excess_cost:total("excess_cost",stable),
    submission_comparable:comparable.length,submission_net_units:comparable.length?total("variance_at_submit",comparable):null,
    submission_net_cost:comparable.length?total("variance_cost_at_submit",comparable):null,
  };
}
const BASIS="For entries with a save-time snapshot, adjusted physical quantity = raw counted quantity + net recorded stock change after save. Compare with system stock at submission. Earlier entries without a save-time snapshot retain the opening comparison and need cut-off review. Blank means Not Counted, never zero. Check returns, purchases, stock corrections and other recorded changes; negative adjusted counts need recount. Cost and selling prices remain frozen at opening. Values are indicative exposure, not posted loss, profit or proof of theft. This report does not post inventory adjustments.";
function analyzeLines(raw){
  const lines=raw.map(analyzeLine);
  const summary={...summarize(lines),reconciliation_note:BASIS};
  const grouped=new Map();
  for(const row of lines){
    if(!grouped.has(row.category))grouped.set(row.category,[]);
    grouped.get(row.category).push(row);
  }
  const categories=[...grouped].map(([category,rows])=>({category,...summarize(rows)}))
    .sort((a,b)=>b.absolute_variance_cost-a.absolute_variance_cost||b.discrepancies-a.discrepancies||a.category.localeCompare(b.category));
  const ranked=lines.filter(x=>x.counted&&x.variance!==0)
    .sort((a,b)=>b.absolute_variance_cost-a.absolute_variance_cost||Math.abs(b.variance)-Math.abs(a.variance)||a.product_id-b.product_id);
  const rankedShortages=ranked.filter(x=>x.variance<0);
  const rankedOverages=ranked.filter(x=>x.variance>0);
  const point=(label,value,tone)=>({label,value,tone});
  const chart=(title,unit,note,points)=>({kind:"bar",title,unit,note,points});
  const charts=[
    chart("Count outcome by item","Items","Matched, shortage, overage and uncounted are mutually exclusive.",[
      point("Matched",summary.balanced,"positive"),point("Shortage",summary.shortage_items,"negative"),
      point("Overage",summary.excess_items,"positive"),point("Not counted",summary.uncounted,"warning")]),
    chart("Gross cost exposure (GHS)","GHS","Shortages and overages shown separately; neither offsets the need to investigate.",[
      point("Shortage cost",summary.shortage_cost,"negative"),point("Overage cost",summary.excess_cost,"positive")]),
    chart("Counted inventory valuation (GHS)","GHS","Only physically counted items are included in both valuations.",[
      point("System comparison",summary.comparison_counted_cost,"neutral"),point("Adjusted physical count",summary.physical_counted_cost,"positive")]),
    chart("Category variance exposure (GHS)","GHS","Top 8 categories by absolute shortage plus overage value.",categories
      .filter(x=>x.absolute_variance_cost>0).slice(0,8).map(x=>point(x.category,x.absolute_variance_cost,"warning"))),
    chart("Largest shortages at cost (GHS)","GHS","Up to 8 items ranked by gross shortage cost.",rankedShortages.slice(0,8)
      .map(x=>point("#"+x.product_id+" "+x.name,x.shortage_cost,"negative"))),
    chart("Largest overages at cost (GHS)","GHS","Up to 8 items ranked by gross overage cost.",rankedOverages.slice(0,8)
      .map(x=>point("#"+x.product_id+" "+x.name,x.excess_cost,"positive")))
  ];
  const findings=[
    {topic:"Count coverage and reliability",explanation:number(summary.counted)+" of "+number(summary.products)+" items counted ("+(summary.coverage_pct??0)+"%). "+number(summary.uncounted)+" uncounted items hold "+ghs(summary.uncounted_opening_cost)+" of opening book value; no variance is inferred for these items.",action:"Complete uncounted items in a follow-up blind count."},
    {topic:"Inventory shortage exposure",explanation:number(summary.shortage_units)+" missing units across "+number(summary.shortage_items)+" items represent "+ghs(summary.shortage_cost)+" of opening cost and "+ghs(summary.shortage_retail)+" potential selling value. Neither is a realised cash loss.",action:"Recount shortage items; check sales, returns, receipts and transfers."},
    {topic:"Inventory overage and net position",explanation:number(summary.excess_units)+" extra units across "+number(summary.excess_items)+" items represent "+ghs(summary.excess_cost)+" at opening cost. Net signed difference is "+signed(summary.net_variance_cost)+"; gross absolute exposure is "+ghs(summary.absolute_variance_cost)+".",action:"Investigate both shortages and overages separately; do not net away exceptions."},
    {topic:"Movement and cut-off",explanation:number(summary.changed_during_count)+" counted items changed in the system during counting; "+number(summary.missing_submit_snapshot)+" have no submit snapshot. Save-time tracking is available for "+number(summary.movement_tracked_items)+" counted items; "+number(summary.movement_baseline_missing)+" lack a verified baseline and "+number(summary.negative_adjusted_items)+" have a negative adjusted count. "+number(summary.stable_discrepancies)+" discrepancies have no observed net system movement between snapshots.",action:"Reconcile stock movement records and recount if timing cannot be established."},
    {topic:"Cost reliability and prioritisation",explanation:number(summary.high_priority)+" items have at least GHS 1,000 of shortage exposure. "+number(summary.discrepancies_without_cost)+" discrepant items have zero or unavailable opening cost; their quantity differences remain visible but valuation may be understated.",action:"Validate unit costs and investigate high-value exceptions first."},
    {topic:"Business and accounting impact",explanation:"A verified shortage may reduce available stock and inventory value, while an overage can signal recording or supplier discrepancies. Selling-value variance ("+signed(summary.net_variance_retail)+") is potential exposure, not revenue, profit or cash.",action:"Investigate discrepancies and obtain management approval; independent verification is recommended for material variances. Post adjustments separately through authorised controls."},
  ];
  return {lines,summary,categories,charts,findings,top_discrepancies:ranked.slice(0,12)};
}
const c=(key,label,weight=1,numericFormat)=>({key,label,weight,...(numericFormat?{numericFormat}:{})});
const q=(key,label)=>c(key,label,1,"quantity"),m=(key,label)=>c(key,label,1.25,"money");
const ids=[c("product_id","Product ID"),c("name","Item",3)];
const countColumns=[...ids,q("expected","System Basis"),q("actual","Adjusted Physical"),q("variance","Difference"),
  m("unit_cost","Unit Cost (GHS)"),m("net_variance_cost","Signed Cost Diff (GHS)"),{key:"status",label:"Count Status",weight:1},c("risk","Review Priority",1.5)];
const valueColumns=[...ids,m("expected_cost","System Basis Cost (GHS)"),m("actual_cost","Physical Cost (GHS)"),
  m("shortage_cost","Shortage Cost (GHS)"),m("excess_cost","Overage Cost (GHS)"),
  m("absolute_variance_cost","Gross Cost Diff (GHS)"),m("net_variance_cost","Net Cost Diff (GHS)")];
const retailColumns=[...ids,m("unit_price","Unit Price (GHS)"),m("expected_retail","System Basis Retail (GHS)"),
  m("actual_retail","Physical Retail (GHS)"),m("shortage_retail","Shortage Retail (GHS)"),m("excess_retail","Overage Retail (GHS)"),m("net_variance_retail","Net Retail Diff (GHS)")];
const movementColumns=[...ids,q("opening_system","System @ Start"),q("system_at_count","System @ Save"),q("raw_physical","Entered Count"),q("movement_since_save","Net Change After Save"),q("actual","Adjusted Physical"),q("system_at_submit","System @ Submit"),q("stock_movement_during_count","Total System Movement"),q("variance_at_submit","Diff vs Submit"),m("variance_cost_at_submit","Cost vs Submit (GHS)"),c("movement_basis","Comparison Basis",1.5),c("risk","Review Priority",1.5)];
const identityColumns=[...ids,c("barcode","Barcode",1.4),c("size","Size",1.3),c("category","Category",1.5),
  q("shortage_qty","Missing Units"),q("excess_qty","Extra Units"),c("difference_pct","Variance %",1,"percent")];
const categoryColumns=[c("category","Category",2.3),q("products","Items"),q("counted","Counted"),q("uncounted","Not Counted"),
  q("discrepancies","Differences"),q("shortage_units","Missing Units"),q("excess_units","Extra Units"),
  m("shortage_cost","Shortage Cost (GHS)"),m("excess_cost","Overage Cost (GHS)"),m("net_variance_cost","Net Cost (GHS)"),m("absolute_variance_cost","Gross Cost Diff (GHS)")];
const labels={
  products:"Total items",counted:"Counted items",uncounted:"Not counted items",balanced:"Matched items",discrepancies:"Items with differences",
  shortage_items:"Shortage items",excess_items:"Overage items",coverage_pct:"Count coverage %",match_pct:"Matched counted items %",
  expected_units:"System comparison units (counted items only)",counted_units:"Adjusted physical units",opening_units_all:"Opening system units (all items)",
  uncounted_opening_units:"Opening system units not counted",shortage_units:"Gross missing units",excess_units:"Gross extra units",
  net_variance_units:"Net signed unit difference",absolute_variance_units:"Gross absolute unit difference",
  opening_inventory_cost:"Opening inventory cost, all items (GHS)",opening_counted_cost:"Opening cost, counted items (GHS)",comparison_counted_cost:"System comparison value, counted items (GHS)",
  physical_counted_cost:"Physical cost, counted items (GHS)",uncounted_opening_cost:"Opening cost, uncounted items (GHS)",
  shortage_cost:"Gross shortage cost (GHS)",shortage_retail:"Potential shortage selling value (GHS)",excess_cost:"Gross overage cost (GHS)",
  excess_retail:"Potential overage selling value (GHS)",net_variance_cost:"Net signed cost difference (GHS)",absolute_variance_cost:"Gross absolute cost exposure (GHS)",
  net_variance_retail:"Net potential selling-value difference (GHS)",shortage_cost_pct:"Shortage cost / comparison cost %",absolute_variance_cost_pct:"Gross cost exposure / comparison cost %",
  changed_during_count:"Counted items with system movement",movement_tracked_items:"Counted items with save-time movement tracking",movement_baseline_missing:"Counted items without save-time movement tracking",negative_adjusted_items:"Negative adjusted quantities - recount",missing_submit_snapshot:"Counted items missing submission snapshot",
  counted_without_cost:"Counted items with zero/unavailable cost",discrepancies_without_cost:"Discrepancies with zero/unavailable cost",
  high_priority:"Shortage items at least GHS 1,000",stable_discrepancies:"Differences with unchanged net system quantity",
  stable_shortage_cost:"Stable-snapshot shortage cost (GHS)",stable_excess_cost:"Stable-snapshot overage cost (GHS)",
  submission_comparable:"Counted items with submit snapshot",submission_net_units:"Indicative net units vs submit snapshot",submission_net_cost:"Indicative net cost vs submit snapshot (GHS)"
};
const date=v=>v?new Date(v).toISOString().slice(0,16).replace("T"," ")+" UTC":"Not available";
function buildCountReport(session,raw,format,who){
  const {lines,summary,categories,charts,findings,top_discrepancies}=analyzeLines(raw);
  const narrativeColumns=[{...c("topic","Finding",2),width:36},{...c("explanation","Business analysis",4),width:72},{...c("action","Recommended action",3),width:55}];
  const metrics=Object.entries(labels).map(([key,label])=>[label,summary[key]??"N/A"]);
  const sessionMeta=[
    ["Count ID",session.id],["Count title",session.title],["Confirmation status",reviewStatus(session)],
    ["Created",date(session.created_at)],["Submitted",date(session.submitted_at)],["Reviewed",session.reviewed_at?date(session.reviewed_at):"Pending"],
    ["Created by",session.created_by_name||session.created_by||"Not recorded"],["Submitted by",session.submitted_by_name||session.submitted_by||"Not recorded"],
    ["Reviewed by",session.reviewed_by_name||session.reviewed_by||"Pending"],["Review notes",session.review_notes||"No review notes recorded"],
    ["Accounting basis",BASIS]
  ];
  const card=(label,value,note,isMoney=false,tone)=>({label,value:value??"N/A",note,isMoney,tone});
  const dashboardCards=[
    card("SHORTAGE COST (GHS)",summary.shortage_cost,"Gross missing stock at cost",true,"FFAC3644"),
    card("OVERAGE COST (GHS)",summary.excess_cost,"Gross extra stock at cost",true,"FF147C55"),
    card("NET COST DIFF (GHS)",summary.net_variance_cost,"Adjusted physical minus system basis",true,summary.net_variance_cost<0?"FFAC3644":"FF147C55"),
    card("COUNT COVERAGE",summary.counted+" / "+summary.products,"Items physically counted"),
    card("GROSS COST EXPOSURE",summary.absolute_variance_cost,"Shortage + overage (GHS)",true),
    card("MISSING UNITS",summary.shortage_units,"Before any adjustment",false,"FFAC3644"),
    card("EXTRA UNITS",summary.excess_units,"Before any adjustment"),
    card("NOT COUNTED ITEMS",summary.uncounted,"Excluded from all variances")
  ];
  const metaColumns=[{...c("measure","Measure",3),width:42},{...c("value","Recorded value",5),width:82}];
  const rowsFor=(pairs)=>pairs.map(([measure,value])=>({measure,value}));
  // The workbook/CSV gets a single filterable item ledger, while PDF and Word
  // repeat the product ID/name in narrower tables for legibility.
  const wide=["xlsx","csv"].includes(String(format||"xlsx").toLowerCase());
  const allColumns=[...countColumns,...identityColumns.slice(2),...valueColumns.slice(2).filter(x=>!countColumns.some(y=>y.key===x.key)),
    ...retailColumns.slice(2),...movementColumns.slice(2).filter(x=>!countColumns.some(y=>y.key===x.key)),c("notes","Investigation guidance",2)];
  const lineSections=wide?[{name:"All items",columns:allColumns,rows:lines}]:[
    {name:"All items - quantity and cost",columns:countColumns,rows:lines},
    {name:"Inventory valuation",columns:valueColumns,rows:lines.filter(x=>x.counted&&x.variance!==0)},
    {name:"Selling value exposure",columns:retailColumns,rows:lines.filter(x=>x.counted&&x.variance!==0)},
    {name:"Product identity and units",columns:identityColumns,rows:lines}
  ];
  return {
    format,title:"Blind Stock Count | "+session.title,
    description:"Inventory reconciliation and business-impact assessment. "+reviewStatus(session)+". No stock adjustment posted.",
    branch:session.branch_code+" - "+session.branch_name,
    period:"Opening "+date(session.created_at)+" / Submitted "+date(session.submitted_at),
    generatedBy:who,filename:"chalin03-blind-count-"+session.branch_id+"-"+session.id,
    primarySectionName:"Business impact and actions",columns:narrativeColumns,rows:findings,metrics,
    dashboardCards,charts,reportBasisNote:BASIS,
    sections:[
      {name:"Count confirmation",columns:metaColumns,rows:rowsFor(sessionMeta)},
      {name:"Financial and count totals",columns:metaColumns,rows:rowsFor(metrics)},
      {name:"Category analysis",columns:categoryColumns,rows:categories},
      {name:"Priority discrepancies",columns:countColumns,rows:top_discrepancies},
      ...lineSections,
      {name:"Shortages",columns:countColumns,rows:lines.filter(x=>x.shortage_qty>0)},
      {name:"Overages",columns:countColumns,rows:lines.filter(x=>x.excess_qty>0)},
      {name:"Count Drift Review",columns:movementColumns,rows:lines.filter(x=>x.movement_flag||x.submission_snapshot_missing||x.negative_adjusted_count)},
      {name:"Matching Stock",columns:countColumns,rows:lines.filter(x=>x.counted&&x.variance===0)},
      {name:"Not Counted",columns:countColumns,rows:lines.filter(x=>!x.counted)}
    ]
  };
}
async function exportCount(res,session,raw,format,who){
  return sendAuditExport(res,buildCountReport(session,raw,format,who));
}
module.exports={analyzeLine,analyzeLines,validInt,exportCount,buildCountReport};
