"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireRole}=require("../middleware/roleMiddleware");
const {requirePermission}=require("../middleware/permissionMiddleware");
const countAccess=require("../services/sparePartsBlindCountAccess");
const {SCHEMA}=require("../services/sparePartsBlindCountSchema");
const {projectCount}=require("../services/sparePartsBlindCountMovement");
const {COUNT_PERMISSION,COUNT_ROLES,ownsCount,isSubmitted,hasCountAccess}=countAccess;
const {analyzeLines,exportCount,validInt}=require("../services/sparePartsBlindCountAnalysis");
const {isSelfReview,canReviewBlindCount,storedReviewMode}=require("../services/sparePartsBlindCountReviewPolicy");
const router=express.Router();
router.use(requireRole(...COUNT_ROLES));
router.use(requirePermission(COUNT_PERMISSION));

let schemaPromise;
function ready(){
  if(!schemaPromise) schemaPromise=(async()=>{
    for(const statement of SCHEMA)await pool.query(statement);
  })().catch(err=>{schemaPromise=null;throw err});
  return schemaPromise;
}
const storeId=req=>Number.isSafeInteger(Number(req.user?.branch_id))&&Number(req.user.branch_id)>0?Number(req.user.branch_id):null;
const idNum=s=>/^[1-9]\d{0,14}$/.test(String(s||""))?Number(s):null;
const text=(v,max)=>String(v||"").trim().slice(0,max);
const actor=req=>Number.isInteger(Number(req.user?.id))&&Number(req.user.id)>0?Number(req.user.id):null;
async function session(db,id,branch,userId,{lock=false,ownerOnly=false}={}){
 // Lock only the count/branch when changing its state; names are read-only
 // provenance for a revealed report, not inputs to approval authorisation.
 const names=lock?"":",creator.full_name AS created_by_name,submitter.full_name AS submitted_by_name,reviewer.full_name AS reviewed_by_name";
 const joins=lock?"":" LEFT JOIN users creator ON creator.id=c.created_by LEFT JOIN users submitter ON submitter.id=c.submitted_by LEFT JOIN users reviewer ON reviewer.id=c.reviewed_by";
 const [rows]=await db.query("SELECT c.*,b.code AS branch_code,b.name AS branch_name"+names+
   " FROM spare_parts_blind_counts c INNER JOIN branches b ON b.id=c.branch_id"+joins+
   " WHERE c.id=? AND c.branch_id=? LIMIT 1"+(lock?" FOR UPDATE":""),[id,branch]);
 const count=rows[0]||null;
 // Locking writes first lock the count row, then the share row. Grant,
 // revoke and review serialize on that same count row.
 return await hasCountAccess(db,count,userId,{ownerOnly,lock})?count:null;
}
async function items(db,id,branch,draft=false){
 const [rows]=await db.query("SELECT i.*,e.system_qty_at_save,e.captured_at AS movement_basis_at"+(draft?",p.quantity AS system_qty_now":"")+
   " FROM spare_parts_blind_count_items i LEFT JOIN spare_parts_blind_count_entry_basis e ON e.count_id=i.count_id AND e.product_id=i.product_id"+
   (draft?" LEFT JOIN products p ON p.id=i.product_id AND p.branch_id=?":"")+
   " WHERE i.count_id=? ORDER BY i.product_name,i.product_id",draft?[branch,id]:[id]);return rows;
}
function view(item,reveal){
 const projected=projectCount(item.counted_qty,item.system_qty_at_save,reveal?item.system_qty_at_submit:item.system_qty_now);
 const common={product_id:item.product_id,name:item.product_name,
   barcode:item.barcode||"",category:item.category||"",size:item.product_size||"",
   counted_qty:item.counted_qty,adjusted_counted_qty:projected.adjusted,recorded_movement_since_save:projected.movement,
   movement_tracked:projected.tracked,movement_baseline_missing:projected.entered!==null&&!projected.tracked,
   adjusted_count_negative:projected.negative};
 if(!reveal)return common;
 return {...common,expected_qty:Number(item.expected_qty),unit_cost:Number(item.unit_cost),
   unit_price:Number(item.unit_price),system_qty_at_submit:item.system_qty_at_submit,
   system_qty_at_save:item.system_qty_at_save,movement_basis_at:item.movement_basis_at};
}
router.use((req,res,next)=>{
 res.setHeader("Cache-Control","private, no-store");
 if(!storeId(req))return res.status(400).json({status:"error",code:"STORE_REQUIRED",message:"Select your authorised Spare Parts store."});
 if(!actor(req))return res.status(401).json({status:"error",message:"Sign in again before using stock counts."});
 next();
});
router.get("/",async(req,res)=>{
 try{
  await ready();const branch=storeId(req);
  const [records]=await pool.query([
    "SELECT c.id,c.title,c.status,c.created_at,c.submitted_at,c.reviewed_at,",
    "creator.full_name AS created_by_name,(c.created_by=?) AS is_owner,",
    "(SELECT COUNT(*) FROM spare_parts_blind_count_items i WHERE i.count_id=c.id) AS total_items,",
    "(SELECT COUNT(*) FROM spare_parts_blind_count_items i WHERE i.count_id=c.id AND i.counted_qty IS NOT NULL) AS completed_items",
    "FROM spare_parts_blind_counts c LEFT JOIN users creator ON creator.id=c.created_by",
    "WHERE c.branch_id=? AND (c.created_by=? OR (c.status IN ('submitted','reviewed') AND EXISTS (",
    "SELECT 1 FROM spare_parts_blind_count_shares sh WHERE sh.count_id=c.id AND sh.viewer_id=? AND sh.revoked_at IS NULL)))",
    "ORDER BY c.created_at DESC,c.id DESC LIMIT 100"
  ].join(" "),[actor(req),branch,actor(req),actor(req)]);
  return res.json({status:"success",sessions:records});
 }catch(e){console.error("Stock count list",e);return res.status(503).json({status:"error",message:"Could not load stock-count sessions."})}
});
router.post("/",async(req,res)=>{
 const title=text(req.body?.title,150);
 if(title.length<4)return res.status(400).json({status:"error",message:"Give this count a descriptive name (minimum four characters)."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const branch=storeId(req);
  const [stocks]=await db.query([
    "SELECT id,name,size,category,barcode,quantity,cost_price,selling_price",
    "FROM products WHERE branch_id=? AND is_active=TRUE ORDER BY id FOR UPDATE"
  ].join(" "),[branch]);
  if(!stocks.length){await db.rollback();return res.status(409).json({status:"error",message:"This store has no active products to count."})}
  if(stocks.length>15000){await db.rollback();return res.status(422).json({status:"error",message:"Too many products for one session. Contact the system administrator."})}
  const [created]=await db.query("INSERT INTO spare_parts_blind_counts (branch_id,title,created_by) VALUES (?,?,?)",[branch,title,actor(req)]);
  const countId=created.insertId;
  for(let offset=0;offset<stocks.length;offset+=300){
    const batch=stocks.slice(offset,offset+300);
    const marks=batch.map(()=>"(?,?,?,?,?,?,?,?,?)").join(",");
    const params=batch.flatMap(p=>[countId,p.id,String(p.name||""),p.size||"",p.category||"",p.barcode||"",Number(p.quantity||0),Number(p.cost_price||0),Number(p.selling_price||0)]);
    await db.query("INSERT INTO spare_parts_blind_count_items (count_id,product_id,product_name,product_size,category,barcode,expected_qty,unit_cost,unit_price) VALUES "+marks,params);
  }
  await db.commit();
  return res.status(201).json({status:"success",count_id:countId,product_count:stocks.length,message:"Private blind count created. Only you can see it until submission and sharing."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count create",e);return res.status(503).json({status:"error",message:"Could not create the count. No inventory was changed."})}
 finally{db?.release()}
});
router.get("/:id",async(req,res)=>{
 try{
  await ready();const id=idNum(req.params.id);if(!id)return res.status(400).json({status:"error",message:"Invalid stock-count ID."});
  const s=await session(pool,id,storeId(req),actor(req));
  if(!s)return res.status(404).json({status:"error",message:"Stock count was not found in this store."});
  const reveal=s.status!=="draft";
  const all=await items(pool,id,storeId(req),!reveal);
  const owner=ownsCount(s,actor(req));
  const result={status:"success",session:{id:s.id,title:s.title,status:s.status,is_owner:owner,created_by_name:s.created_by_name,can_edit:owner&&!reveal,can_manage_sharing:owner&&reveal,created_at:s.created_at,submitted_at:s.submitted_at,reviewed_at:s.reviewed_at,review_notes:s.review_notes},items:all.map(x=>view(x,reveal)),progress:{total:all.length,counted:all.filter(x=>x.counted_qty!==null).length}};
  if(reveal){
    const canReview=canReviewBlindCount(s,req.user?.role,actor(req));
    Object.assign(result.session,{
      submitted_by_name:s.submitted_by_name,reviewed_by_name:s.reviewed_by_name,
      can_review:canReview,
      review_mode:s.status==="reviewed"?storedReviewMode(s):canReview?(isSelfReview(s,actor(req))?"self":"independent"):null
    });
    result.analysis=analyzeLines(all);
  }
  return res.json(result);
 }catch(e){console.error("Stock count read",e);return res.status(503).json({status:"error",message:"Could not open this stock count."})}
});
router.put("/:id/entries",async(req,res)=>{
 const id=idNum(req.params.id),list=req.body?.entries;
 if(!id||!Array.isArray(list)||!list.length||list.length>300)return res.status(400).json({status:"error",message:"Supply 1–300 valid product counts."});
 const seen=new Set();
 const valid=list.every(entry=>{
  const product=idNum(entry?.product_id);
  if(!product||seen.has(product))return false;
  seen.add(product);
  return entry?.counted_qty===null||validInt(entry?.counted_qty);
 });
 if(!valid)return res.status(400).json({status:"error",message:"Count quantities must be non-negative whole numbers. Use an empty field for uncounted items, not zero."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});
  if(!s){await db.rollback();return res.status(404).json({status:"error",message:"Stock count not found in this store."})}
  if(s.status!=="draft"){await db.rollback();return res.status(409).json({status:"error",message:"Submitted stock counts are immutable. Start a new count for revisions."})}
  // Serialize with the same product-row locks used by posted inventory transactions.
  // Save the raw input and its system baseline atomically; never show the baseline
  // in a draft response. A re-count resets the basis, not the original session.
  const productIds=list.map(row=>Number(row.product_id)).sort((a,b)=>a-b);
  const [stocks]=await db.query("SELECT id,quantity FROM products WHERE branch_id=? AND id IN ("+productIds.map(()=>"?").join(",")+") ORDER BY id FOR UPDATE",[storeId(req),...productIds]);
  const stockById=new Map(stocks.map(row=>[Number(row.id),row.quantity]));
  for(const row of list){
    const product=Number(row.product_id);
    if(row.counted_qty!==null&&!stockById.has(product))throw Object.assign(new Error("Product unavailable in this store; recount required."),{statusCode:409});
    const [result]=await db.query("UPDATE spare_parts_blind_count_items SET counted_qty=?,counted_by=?,counted_at=NOW() WHERE count_id=? AND product_id=?",
      [row.counted_qty===null?null:Number(row.counted_qty),actor(req),id,product]);
    if(result.affectedRows!==1)throw Object.assign(new Error("Unknown product or stale session."),{statusCode:409});
    if(row.counted_qty!==null)await db.query("INSERT INTO spare_parts_blind_count_entry_basis (count_id,product_id,system_qty_at_save,captured_at) VALUES (?,?,?,NOW(6)) ON DUPLICATE KEY UPDATE system_qty_at_save=VALUES(system_qty_at_save),captured_at=VALUES(captured_at)",[id,product,stockById.get(product)]);
  }
  await db.commit();
  return res.json({status:"success",saved:list.length,message:"Count entries saved. System quantities are still hidden."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count entry save",e);return res.status(e.statusCode||503).json({status:"error",message:"Could not save all entries safely; none of this batch was applied."})}
 finally{db?.release()}
});
router.post("/:id/submit",async(req,res)=>{
 const id=idNum(req.params.id);if(!id)return res.status(400).json({status:"error",message:"Invalid count."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});
  if(!s){await db.rollback();return res.status(404).json({status:"error",message:"Stock count not found."})}
  if(s.status!=="draft"){await db.rollback();return res.status(409).json({status:"error",message:"This count has already been submitted."})}
  // Incomplete counts are valid audit evidence. Null remains Not Counted;
  // it must NEVER be rewritten to zero or included in shortage totals.
  const [updated]=await db.query([
    "UPDATE spare_parts_blind_count_items i",
    "LEFT JOIN products p ON p.id=i.product_id AND p.branch_id=?",
    "SET i.system_qty_at_submit=p.quantity",
    "WHERE i.count_id=?"
  ].join(" "),[storeId(req),id]);
  void updated;
  const [saved]=await db.query("UPDATE spare_parts_blind_counts SET status='submitted',submitted_by=?,submitted_at=NOW() WHERE id=? AND branch_id=? AND status='draft'",[actor(req),id,storeId(req)]);
  if(saved.affectedRows!==1)throw new Error("Concurrent submission detected.");
  await db.commit();
  return res.json({status:"success",message:"Count saved. Blank quantities are marked Not Counted in exports and excluded from differences. No product stock was changed."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count submit",e);return res.status(503).json({status:"error",message:"Could not submit the count. Inventory was not changed."})}
 finally{db?.release()}
});
router.post("/:id/review",async(req,res)=>{
 if(!["admin","manager"].includes(String(req.user?.role||"").toLowerCase()))
   return res.status(403).json({status:"error",message:"Only a manager or administrator may approve a stock count."});
 const id=idNum(req.params.id),notes=text(req.body?.notes,2000);
 if(!id||notes.length<8)return res.status(400).json({status:"error",message:"Enter meaningful review notes (at least eight characters)."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true});
  if(!s){await db.rollback();return res.status(404).json({status:"error",message:"Count not found."})}
  if(s.status!=="submitted"){await db.rollback();return res.status(409).json({status:"error",message:"Only submitted counts can be reviewed."})}
  if(!canReviewBlindCount(s,req.user?.role,actor(req))){
    await db.rollback();return res.status(403).json({status:"error",message:"An administrator cannot approve their own count. A manager may confirm their own count."})
  }
  const [saved]=await db.query("UPDATE spare_parts_blind_counts SET status='reviewed',reviewed_by=?,reviewed_at=NOW(),review_notes=? WHERE id=? AND branch_id=? AND status='submitted'",[actor(req),notes,id,storeId(req)]);
  if(saved.affectedRows!==1)throw new Error("Concurrent review detected.");
  const self=isSelfReview(s,actor(req));
  await db.commit();return res.json({status:"success",review_mode:self?"self":"independent",message:(self?"Manager self-approval saved.":"Independent approval saved.")+" Inventory quantities remain unchanged."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count review",e);return res.status(503).json({status:"error",message:"Could not record stock-count approval."})}
 finally{db?.release()}
});
router.get("/:id/visibility",async(req,res)=>{
 try{
  await ready();const id=idNum(req.params.id);
  if(!id)return res.status(400).json({status:"error",message:"Invalid count ID."});
  const s=await session(pool,id,storeId(req),actor(req));
  if(!s)return res.status(404).json({status:"error",message:"Count not found."});
  return res.json({accessible:true});
 }catch(e){console.error("Stock count visibility",e);return res.status(503).json({status:"error",message:"Could not verify count access."})}
});
// Only the creator can inspect or change access; even another administrator
// cannot discover the sharing roster or add themselves as a viewer.
router.get("/:id/access",async(req,res)=>{
 try{
  await ready();const id=idNum(req.params.id);
  if(!id)return res.status(400).json({status:"error",message:"Invalid count ID."});
  const s=await session(pool,id,storeId(req),actor(req),{ownerOnly:true});
  if(!s)return res.status(404).json({status:"error",message:"Count not found."});
  if(!isSubmitted(s))return res.status(409).json({status:"error",message:"Submit your count before sharing it."});
  const [grants]=await pool.query(
    "SELECT sh.viewer_id AS user_id,COALESCE(u.full_name,u.username,CONCAT('User #',sh.viewer_id)) AS name,u.role,sh.granted_at FROM spare_parts_blind_count_shares sh LEFT JOIN users u ON u.id=sh.viewer_id WHERE sh.count_id=? AND sh.revoked_at IS NULL ORDER BY sh.granted_at,sh.id",
    [id]);
  const eligible=await countAccess.eligibleCountViewers(pool,storeId(req),actor(req));
  const active=new Set(grants.map(g=>Number(g.user_id)));
  const eligibleIds=new Set(eligible.map(u=>u.user_id));
  return res.json({status:"success",shared_with:grants.map(g=>({...g,currently_eligible:eligibleIds.has(Number(g.user_id))})),eligible_users:eligible.filter(u=>!active.has(u.user_id))});
 }catch(e){console.error("Stock count access list",e);return res.status(503).json({status:"error",message:"Could not load sharing access."})}
});
router.put("/:id/access/:userId",async(req,res)=>{
 const id=idNum(req.params.id),viewer=idNum(req.params.userId);
 if(!id||!viewer||viewer===actor(req))return res.status(400).json({status:"error",message:"Choose an eligible recipient."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});
  if(!s){await db.rollback();return res.status(404).json({status:"error",message:"Count not found."})}
  if(!isSubmitted(s)){await db.rollback();return res.status(409).json({status:"error",message:"Submit your count before sharing it."})}
  const eligible=await countAccess.eligibleCountViewers(db,storeId(req),actor(req),viewer);
  if(!eligible.length){await db.rollback();return res.status(403).json({status:"error",message:"This user is not eligible to view stock counts in this store."})}
  // Serialize on the owner count record; re-adding an active grant is safe.
  if(!await hasCountAccess(db,s,viewer,{lock:true})){
   await db.query("INSERT INTO spare_parts_blind_count_shares (count_id,viewer_id,granted_by) VALUES (?,?,?)",[id,viewer,actor(req)]);
  }
  await db.commit();return res.json({status:"success",message:"Shared with "+eligible[0].name+"."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count share",e);return res.status(503).json({status:"error",message:"Could not grant access."})}
 finally{db?.release()}
});
router.delete("/:id/access/:userId",async(req,res)=>{
 const id=idNum(req.params.id),viewer=idNum(req.params.userId);
 if(!id||!viewer||viewer===actor(req))return res.status(400).json({status:"error",message:"Choose a shared user."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});
  if(!s){await db.rollback();return res.status(404).json({status:"error",message:"Count not found."})}
  await db.query("UPDATE spare_parts_blind_count_shares SET revoked_at=NOW(),revoked_by=? WHERE count_id=? AND viewer_id=? AND revoked_at IS NULL",[actor(req),id,viewer]);
  await db.commit();return res.json({status:"success",message:"Access revoked. New views and downloads are blocked."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Stock count revoke",e);return res.status(503).json({status:"error",message:"Could not revoke access."})}
 finally{db?.release()}
});
router.get("/:id/export",async(req,res)=>{
 try{
  await ready();const id=idNum(req.params.id);
  if(!id)return res.status(400).json({status:"error",message:"Invalid count ID."});
  const s=await session(pool,id,storeId(req),actor(req));
  if(!s)return res.status(404).json({status:"error",message:"Stock count not found in your store."});
  if(s.status==="draft")return res.status(409).json({status:"error",message:"Submit the blind count before downloading variance details."});
  const all=await items(pool,id,storeId(req));
  return await exportCount(res,s,all,req.query.format,req.user?.full_name||req.user?.username);
 }catch(e){console.error("Stock count export",e);if(res.headersSent)return;return res.status(503).json({status:"error",message:"Could not prepare the variance export."})}
});
module.exports=router;
