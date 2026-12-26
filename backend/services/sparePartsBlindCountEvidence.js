"use strict";
const {createHash}=require("node:crypto");
const validInt=v=>(typeof v==="number"||typeof v==="string"&&/^\d+$/.test(v))&&Number.isSafeInteger(Number(v))&&Number(v)>=0&&Number(v)<=1000000000;
const statuses=new Set(["shortage","excess","balanced","zero","unconfirmed","uncounted","inactive","duplicate","unregistered"]);
const confirmed=new Set(["shortage","excess","balanced","zero"]);
const clean=(v,max)=>typeof v==="string"?v.trim().slice(0,max):"";
const quantity=v=>v==null?null:validInt(v)?Number(v):NaN;
function normalizeEvidence(rows){
 if(!Array.isArray(rows)||rows.length<1||rows.length>15000)throw Error("Supply 1–15,000 evidence rows.");
 return rows.map((r,i)=>{
  if(!r||!statuses.has(r.status))throw Error("Invalid evidence status at row "+(i+1));
  const product_id=r.product_id==null?null:Number(r.product_id),counted_qty=quantity(r.counted_qty),printed_qty=quantity(r.printed_qty);
  if(product_id!==null&&(!Number.isInteger(product_id)||product_id<=0||product_id>2147483647)||Number.isNaN(counted_qty)||Number.isNaN(printed_qty))throw Error("Invalid ID or quantity at row "+(i+1));
  const name=clean(r.name,250),size=clean(r.size,160),category=clean(r.category,160),source=clean(r.source,200),notes=clean(r.notes,600);
  const page=Number(r.page),row=Number(r.row);
  if(!source||!Number.isInteger(page)||page<1||page>10000||!Number.isInteger(row)||row<1||row>100000)throw Error("Source, page and row required at entry "+(i+1));
  if(r.status==="unregistered"?product_id!==null||!name||counted_qty===null:product_id===null)throw Error("Provide a valid product ID or unregistered name at row "+(i+1));
  if(confirmed.has(r.status)&&counted_qty===null)throw Error("Confirmed records require a physical quantity.");
  if(r.status==="zero"&&counted_qty!==0)throw Error("Zero balance requires an explicit zero.");
  if(["duplicate","inactive"].includes(r.status)&&counted_qty!==null)throw Error("Catalogue exceptions are not physical counts.");
  return {product_id,name,size,category,source,page,row,status:r.status,printed_qty,counted_qty,notes};
 });
}
const fingerprint=(branch,date,rows)=>createHash("sha256").update(JSON.stringify([branch,date,rows])).digest("hex");
function groupEvidence(rows){
 const map=new Map();
 for(const r of rows){if(r.product_id==null)continue;const g=map.get(Number(r.product_id))||[];g.push(r);map.set(Number(r.product_id),g);}
 return map;
}
function resolveGroup(group){
 if(!group?.length)return {actual:null,status:"Not in documents"};
 const counts=group.filter(r=>confirmed.has(r.status)).map(r=>Number(r.counted_qty));
 if(new Set(counts).size>1||counts.length&&group.some(r=>!confirmed.has(r.status)))return {actual:null,status:"Conflicting evidence"};
 if(counts.length)return {actual:counts[0],status:counts.length>1?"Repeated same count":"Confirmed"};
 return {actual:null,status:group.map(r=>r.status).filter((x,i,a)=>a.indexOf(x)===i).join(", ")};
}
function quantityAnalysis(items,evidence=[],historical=false){
 const groups=groupEvidence(evidence);
 const lines=items.map(r=>{
  const counted=r.counted_qty!==null&&r.counted_qty!==undefined,expected=Number(r.expected_qty),actual=counted?Number(r.counted_qty):null;
  const variance=counted?actual-expected:null,atSubmit=r.system_qty_at_submit==null?null:Number(r.system_qty_at_submit);
  const group=groups.get(Number(r.product_id)),resolved=resolveGroup(group);
  return {product_id:Number(r.product_id),name:r.product_name,size:r.product_size||"",category:r.category||"Uncategorised",barcode:r.barcode||"",counted,expected,actual,variance,
   shortage_qty:counted?Math.max(0,-variance):null,excess_qty:counted?Math.max(0,variance):null,absolute_variance_units:counted?Math.abs(variance):null,
   selling_unit_price:!historical&&Number(r.unit_price)>0&&Number.isFinite(Number(r.unit_price))?Number(r.unit_price):null,
   difference_pct:counted&&expected>0?Math.round(variance/expected*1000)/10:null,
   system_at_submit:atSubmit,stock_movement_during_count:atSubmit===null?null:atSubmit-expected,movement_flag:atSubmit!==null&&atSubmit!==expected,submission_snapshot_missing:!historical&&atSubmit===null,
   status:counted?(variance<0?"Shortage":variance>0?"Overage":"Matched"):"Not Counted",
   risk:historical?resolved.status:counted?"":"Not Counted",
   evidence_status:historical?resolved.status:counted?"Confirmed":"Not counted",
   printed_qty:group?.length===1?group[0].printed_qty:null,
   reference_difference:group?.length===1&&group[0].printed_qty!=null?expected-Number(group[0].printed_qty):null};
 });
 const byId=new Set(lines.map(x=>x.product_id));
 const outside=evidence.filter(r=>r.product_id==null||!byId.has(Number(r.product_id)));
 const unreported=lines.filter(x=>!groups.has(x.product_id));
 const sum=(rs,k)=>rs.reduce((v,r)=>v+(Number(r[k])||0),0);
 const tally=rs=>{const checked=rs.filter(x=>x.counted);return {products:rs.length,counted:checked.length,uncounted:rs.length-checked.length,balanced:checked.filter(x=>x.variance===0).length,shortage_items:checked.filter(x=>x.variance<0).length,excess_items:checked.filter(x=>x.variance>0).length,expected_units:sum(checked,"expected"),counted_units:sum(checked,"actual"),shortage_units:sum(checked,"shortage_qty"),excess_units:sum(checked,"excess_qty"),net_variance_units:sum(checked,"variance"),uncounted_opening_units:sum(rs.filter(x=>!x.counted),"expected"),absolute_variance_units:sum(checked,"absolute_variance_units"),total_opening_units:sum(rs,"expected"),match_pct:checked.length?Math.round(checked.filter(x=>x.variance===0).length/checked.length*1000)/10:null,coverage_pct:rs.length?Math.round(checked.length/rs.length*1000)/10:0};};
 const cats=new Map();for(const l of lines){const g=cats.get(l.category)||[];g.push(l);cats.set(l.category,g);}
 const result={lines,summary:{...tally(lines),unregistered_items:outside.filter(x=>x.status==="unregistered").length,unregistered_units:sum(outside.filter(x=>x.status==="unregistered"),"counted_qty"),unmatched_id_rows:outside.filter(x=>x.product_id!=null).length,not_in_documents:historical?unreported.length:null,not_in_documents_units:historical?sum(unreported,"expected"):null,not_in_documents_positive:historical?unreported.filter(x=>x.expected>0).length:null,conflict_items:lines.filter(x=>x.evidence_status==="Conflicting evidence").length,source_balance_changes:lines.filter(x=>x.reference_difference!==null&&x.reference_difference!==0).length},categories:Array.from(cats,([category,rs])=>({category,...tally(rs)})).sort((a,b)=>b.absolute_variance_units-a.absolute_variance_units||a.category.localeCompare(b.category)),outside};
 const s=result.summary, f=(topic,explanation,action)=>({topic,explanation,action});
 const top=lines.filter(x=>x.counted&&x.variance!==0).sort((a,b)=>b.absolute_variance_units-a.absolute_variance_units||a.product_id-b.product_id);
 const shortages=top.filter(x=>x.variance<0),excesses=top.filter(x=>x.variance>0);
 const valued=top.filter(x=>x.selling_unit_price!==null), rounding=v=>Math.round(v*100)/100;
 const shortage=rounding(valued.reduce((v,x)=>v+x.shortage_qty*x.selling_unit_price,0)), excess=rounding(valued.reduce((v,x)=>v+x.excess_qty*x.selling_unit_price,0));
 const selling_value=historical?{available:false,reason:"Historical selling prices were not verified or frozen."}:{available:valued.length>0||top.length===0,priced_discrepancies:valued.length,unpriced_discrepancies:top.length-valued.length,shortage,excess,net:rounding(excess-shortage),gross:rounding(shortage+excess)};
 const fmt=n=>Number(n).toLocaleString("en-GH",{maximumFractionDigits:2});
 const findings=[
 f("Count completeness",fmt(s.counted)+" of "+fmt(s.products)+" products counted ("+s.coverage_pct+"%). "+fmt(s.uncounted_opening_units)+" system units remain outside confirmed variances.","Recount every incomplete or conflicting entry; blank is not zero."),
 f("Inventory accuracy",fmt(s.balanced)+" products matched; "+fmt(s.shortage_items)+" shortages and "+fmt(s.excess_items)+" overages. "+fmt(s.absolute_variance_units)+" gross units differ; net "+fmt(s.net_variance_units)+" units.","Investigate shortages and excesses separately; offsets do not resolve discrepancies."),
 f("Priority discrepancies",top.length?top.slice(0,3).map(x=>x.name+" (#"+x.product_id+"): "+(x.variance>0?"+":"")+fmt(x.variance)).join("; ")+".":"No differences among verified counts.","Recount priority products, verify pack sizes, and trace stock movements."),
 f("Outside the register",fmt(s.unregistered_items)+" unregistered lines ("+fmt(s.unregistered_units)+" physical units), "+fmt(s.unmatched_id_rows)+" unmatched source IDs.","Match to existing items before registering new products; do not add to confirmed stock totals."),
 ...(historical?[f("Historical evidence",fmt(s.not_in_documents)+" historical products absent from documents; "+fmt(s.source_balance_changes)+" printed balances differ from the system reconstruction; "+fmt(s.conflict_items)+" conflicts.","Verify source dates, transaction trails and all unresolved evidence.")]:[f("Movements while counting",fmt(lines.filter(x=>x.movement_flag).length)+" item balances changed between opening and submission; "+fmt(lines.filter(x=>x.submission_snapshot_missing).length)+" submission snapshots missing.","Reconcile sales, receipts, transfers, returns and adjustments before approving.")]),
 f("Selling-value exposure",historical?selling_value.reason:selling_value.available?"Recorded selling-price exposure on priced discrepancies: GHS "+fmt(selling_value.gross)+" gross ("+fmt(selling_value.unpriced_discrepancies)+" discrepancies unpriced).":"Selling-price evidence is unavailable.","Selling value is not profit, cash loss or verified inventory impairment. Verify price evidence before financial adjustments."),
 f("Approval and controls","This comparison records observations only. No stock adjustment is posted.","Confirm evidence independently and authorize only supported corrections.")
 ];
 const points=(rs,key,tone)=>rs.slice(0,6).map(x=>({label:x.name+" #"+x.product_id,value:x[key],tone}));
 const charts=[
 {title:"Count outcome by item",unit:"items",note:"Uncounted entries are excluded from variances.",points:[{label:"Matched",value:s.balanced,tone:"neutral"},{label:"Shortage",value:s.shortage_items,tone:"negative"},{label:"Overage",value:s.excess_items,tone:"positive"},{label:"Not counted",value:s.uncounted,tone:"warning"}]},
 {title:"Largest shortages",unit:"units",note:"Physical units below system balance.",points:points(shortages,"shortage_qty","negative")},
 {title:"Largest overages",unit:"units",note:"Physical units above system balance.",points:points(excesses,"excess_qty","positive")},
 {title:"Categories by gross difference",unit:"units",note:"Shortage plus excess, without offsetting.",points:result.categories.filter(x=>x.absolute_variance_units>0).slice(0,6).map(x=>({label:x.category,value:x.absolute_variance_units,tone:"neutral"}))}
 ].filter(chart=>chart.points.length);
 return {...result,findings,charts,selling_value,top_discrepancies:top.slice(0,12)};
}
async function getEvidence(db,id){const [r]=await db.query("SELECT id,product_id,name,size,category,source,page,evidence_position,status,printed_qty,counted_qty,notes FROM spare_parts_blind_count_evidence WHERE count_id=? ORDER BY id",[id]);return r.map(({evidence_position,...rest})=>({...rest,row:evidence_position}));}
async function getContext(db,id){const [r]=await db.query("SELECT DATE_FORMAT(stock_date,'%Y-%m-%d') AS stock_date,source_kind,later_products_json FROM spare_parts_blind_count_context WHERE count_id=?",[id]);if(!r[0])return null;const row=r[0];return {stock_date:row.stock_date,source_kind:row.source_kind,later_products:typeof row.later_products_json==="string"?JSON.parse(row.later_products_json):row.later_products_json||[]};}
async function insertEvidence(db,id,rows){for(let i=0;i<rows.length;i+=200){const b=rows.slice(i,i+200);await db.query("INSERT INTO spare_parts_blind_count_evidence (count_id,product_id,name,size,category,source,page,evidence_position,status,printed_qty,counted_qty,notes) VALUES "+b.map(()=>"(?,?,?,?,?,?,?,?,?,?,?,?)").join(","),b.flatMap(r=>[id,r.product_id,r.name,r.size,r.category,r.source,r.page,r.row,r.status,r.printed_qty,r.counted_qty,r.notes]));}}
module.exports={normalizeEvidence,fingerprint,groupEvidence,resolveGroup,quantityAnalysis,getEvidence,getContext,insertEvidence};

