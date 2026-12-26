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
   shortage_qty:counted?Math.max(0,-variance):null,excess_qty:counted?Math.max(0,variance):null,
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
 const tally=rs=>{const checked=rs.filter(x=>x.counted);return {products:rs.length,counted:checked.length,uncounted:rs.length-checked.length,balanced:checked.filter(x=>x.variance===0).length,shortage_items:checked.filter(x=>x.variance<0).length,excess_items:checked.filter(x=>x.variance>0).length,expected_units:sum(checked,"expected"),counted_units:sum(checked,"actual"),shortage_units:sum(checked,"shortage_qty"),excess_units:sum(checked,"excess_qty"),net_variance_units:sum(checked,"variance"),uncounted_opening_units:sum(rs.filter(x=>!x.counted),"expected"),coverage_pct:rs.length?Math.round(checked.length/rs.length*1000)/10:0};};
 const cats=new Map();for(const l of lines){const g=cats.get(l.category)||[];g.push(l);cats.set(l.category,g);}
 return {lines,summary:{...tally(lines),unregistered_items:outside.filter(x=>x.status==="unregistered").length,unregistered_units:sum(outside.filter(x=>x.status==="unregistered"),"counted_qty"),unmatched_id_rows:outside.filter(x=>x.product_id!=null).length,not_in_documents:historical?unreported.length:null,not_in_documents_units:historical?sum(unreported,"expected"):null,not_in_documents_positive:historical?unreported.filter(x=>x.expected>0).length:null,conflict_items:lines.filter(x=>x.evidence_status==="Conflicting evidence").length,source_balance_changes:lines.filter(x=>x.reference_difference!==null&&x.reference_difference!==0).length},categories:Array.from(cats,([category,rs])=>({category,...tally(rs)})),outside};
}
async function getEvidence(db,id){const [r]=await db.query("SELECT id,product_id,name,size,category,source,page,evidence_position,status,printed_qty,counted_qty,notes FROM spare_parts_blind_count_evidence WHERE count_id=? ORDER BY id",[id]);return r.map(({evidence_position,...rest})=>({...rest,row:evidence_position}));}
async function getContext(db,id){const [r]=await db.query("SELECT DATE_FORMAT(stock_date,'%Y-%m-%d') AS stock_date,source_kind,later_products_json FROM spare_parts_blind_count_context WHERE count_id=?",[id]);if(!r[0])return null;const row=r[0];return {stock_date:row.stock_date,source_kind:row.source_kind,later_products:typeof row.later_products_json==="string"?JSON.parse(row.later_products_json):row.later_products_json||[]};}
async function insertEvidence(db,id,rows){for(let i=0;i<rows.length;i+=200){const b=rows.slice(i,i+200);await db.query("INSERT INTO spare_parts_blind_count_evidence (count_id,product_id,name,size,category,source,page,evidence_position,status,printed_qty,counted_qty,notes) VALUES "+b.map(()=>"(?,?,?,?,?,?,?,?,?,?,?,?)").join(","),b.flatMap(r=>[id,r.product_id,r.name,r.size,r.category,r.source,r.page,r.row,r.status,r.printed_qty,r.counted_qty,r.notes]));}}
module.exports={normalizeEvidence,fingerprint,groupEvidence,resolveGroup,quantityAnalysis,getEvidence,getContext,insertEvidence};
