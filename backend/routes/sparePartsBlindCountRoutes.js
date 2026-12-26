"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireRole}=require("../middleware/roleMiddleware");
const {requirePermission}=require("../middleware/permissionMiddleware");
const countAccess=require("../services/sparePartsBlindCountAccess");
const {SCHEMA}=require("../services/sparePartsBlindCountSchema");
const {COUNT_PERMISSION,COUNT_ROLES,ownsCount,isSubmitted,hasCountAccess}=countAccess;
const {analyzeLines,exportCount,validInt}=require("../services/sparePartsBlindCountAnalysis");
const {isSelfReview,canReviewBlindCount,storedReviewMode}=require("../services/sparePartsBlindCountReviewPolicy");
const {reportingPeriod,loadHistoricalProducts}=require("../services/historicalInventoryService");
const {buildQuantityReport,quantityReportFormat}=require("../services/sparePartsBlindCountQuantityReport");
const evidenceService=require("../services/sparePartsBlindCountEvidence");
const {canViewProductCost}=require("../security/productCostPrivacy");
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
async function items(db,id){
 const [rows]=await db.query("SELECT i.* FROM spare_parts_blind_count_items i WHERE i.count_id=? ORDER BY i.product_name,i.product_id",[id]);return rows;
}
function view(item,reveal,canSeeCost=false,historical=false){
 const common={product_id:item.product_id,name:item.product_name,
   barcode:item.barcode||"",category:item.category||"",size:item.product_size||"",
   counted_qty:item.counted_qty};
 if(!reveal)return common;
 return {...common,expected_qty:Number(item.expected_qty),...(canSeeCost&&!historical?{unit_cost:Number(item.unit_cost)}:{}),
   unit_price:historical?null:Number(item.unit_price),system_qty_at_submit:item.system_qty_at_submit};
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
    "creator.full_name AS created_by_name,(c.created_by=?) AS is_owner,DATE_FORMAT(ctx.stock_date,'%Y-%m-%d') AS stock_date,",
    "(SELECT COUNT(*) FROM spare_parts_blind_count_items i WHERE i.count_id=c.id) AS total_items,",
    "(SELECT COUNT(*) FROM spare_parts_blind_count_items i WHERE i.count_id=c.id AND i.counted_qty IS NOT NULL) AS completed_items",
    "FROM spare_parts_blind_counts c LEFT JOIN users creator ON creator.id=c.created_by LEFT JOIN spare_parts_blind_count_context ctx ON ctx.count_id=c.id",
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
// Explicit, submitted historical import. The server reconstructs its own as-of
// quantities, never trusts a supplied system balance, and writes count tables only.
router.post("/historical-import",async(req,res)=>{
 if(!["admin","auditor"].includes(String(req.user?.role||"").toLowerCase()))return res.status(403).json({status:"error",message:"Historical audit imports require an administrator or auditor."});
 let period,records;const title=text(req.body?.title,150),branch=storeId(req),user=actor(req);
 try{period=reportingPeriod(null,req.body?.stock_date);if(!period||title.length<4)throw Error("Stock date and descriptive title required.");records=evidenceService.normalizeEvidence(req.body?.evidence);}
 catch(e){return res.status(400).json({status:"error",message:e.message});}
 let db;try{
  await ready();
  const fingerprint=evidenceService.fingerprint(branch,period.end,records);
  const group=evidenceService.groupEvidence(records);
  // Reconstruction uses a consistent read-only snapshot, with ledger validation.
  let stock;
  try{stock=await loadHistoricalProducts(pool,branch,period);}
  catch{return res.status(409).json({status:"error",message:"The historical stock ledger could not be verified. No count was saved; do not substitute today's quantities."});}
  if(!stock.length||stock.length>15000)return res.status(422).json({status:"error",message:"Historical product register is empty or too large."});
  const [later]=await pool.query("SELECT id AS product_id,name,size,category,quantity,is_active FROM products WHERE branch_id=? AND created_at>=? ORDER BY id",[branch,period.cutoff]);
  db=await pool.getConnection();await db.beginTransaction();
  const [existing]=await db.query("SELECT c.id FROM spare_parts_blind_count_context x JOIN spare_parts_blind_counts c ON c.id=x.count_id WHERE x.fingerprint=? AND c.branch_id=?",[fingerprint,branch]);
  if(existing.length){await db.rollback();const accessible=await session(pool,existing[0].id,branch,user);return accessible?res.json({status:"success",count_id:existing[0].id,message:"This exact evidence was already imported."}):res.status(409).json({status:"error",message:"This evidence was already imported by another authorized user."});}
  const [created]=await db.query("INSERT INTO spare_parts_blind_counts (branch_id,title,status,created_by,submitted_by,submitted_at) VALUES (?,?,'submitted',?,?,NOW())",[branch,title,user,user]);
  const id=created.insertId;
  await db.query("INSERT INTO spare_parts_blind_count_context (count_id,stock_date,source_kind,fingerprint,later_products_json) VALUES (?,?,'historical_import',?,?)",[id,period.end,fingerprint,JSON.stringify(later)]);
  await evidenceService.insertEvidence(db,id,records);
  for(let offset=0;offset<stock.length;offset+=200){
   const batch=stock.slice(offset,offset+200);
   await db.query("INSERT INTO spare_parts_blind_count_items (count_id,product_id,product_name,product_size,category,barcode,expected_qty,unit_cost,unit_price,counted_qty,counted_by,counted_at,system_qty_at_submit,remarks) VALUES "+batch.map(()=>"(?,?,?,?,?,?,?,?,?,?,?,NOW(),?,?)").join(","),batch.flatMap(p=>{
    const resolved=evidenceService.resolveGroup(group.get(Number(p.id)));
    // These imports are explicitly quantity-only. Zero placeholders are never
    // presented as prices or included in financial reports.
    return [id,p.id,String(p.name||""),p.size||"",p.category||"",p.barcode||"",Number(p.quantity),0,0,resolved.actual,resolved.actual===null?null:user,null,p.details_changed?"Master details changed after cutoff; identifiers are current":Number(p.is_active)===1?"Currently active":"Currently inactive"];
   }));
  }
  const viewers=(await countAccess.eligibleCountViewers(db,branch,user)).filter(v=>["admin","auditor"].includes(String(v.role).toLowerCase()));
  for(const viewer of viewers)await db.query("INSERT INTO spare_parts_blind_count_shares (count_id,viewer_id,granted_by) VALUES (?,?,?)",[id,viewer.user_id,user]);
  await db.commit();
  return res.status(201).json({status:"success",count_id:id,shared_count:viewers.length,product_count:stock.length,message:"Historical audit imported and submitted for review. Eligible administrators and auditors have access; live inventory was not changed."});
 }catch(e){try{await db?.rollback()}catch{}console.error("Historical count import failed",e.code||"IMPORT_FAILED");return res.status(503).json({status:"error",message:"Historical import was not saved. No live stock was modified."});}
 finally{db?.release();}
});
router.post("/:id/unregistered",async(req,res)=>{
 const id=idNum(req.params.id);let entry;
 try{entry=evidenceService.normalizeEvidence([{...req.body,product_id:null,status:"unregistered",source:"Physical count",page:1,row:1,printed_qty:null}])[0];}catch(e){return res.status(400).json({status:"error",message:e.message});}
 if(!id)return res.status(400).json({status:"error",message:"Invalid count ID."});
 let db;try{
  await ready();db=await pool.getConnection();await db.beginTransaction();
  const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});
  if(!s||s.status!=="draft"){await db.rollback();return res.status(409).json({status:"error",message:"Only an owned draft can accept new items."});}
  const [existing]=await db.query("SELECT id FROM spare_parts_blind_count_evidence WHERE count_id=? AND product_id IS NULL AND name=? AND size=? AND category=?",[id,entry.name,entry.size,entry.category]);
  if(existing.length){await db.rollback();return res.status(409).json({status:"error",message:"This item has already been added to the draft."});}
  await evidenceService.insertEvidence(db,id,[entry]);await db.commit();
  return res.status(201).json({status:"success",message:"Unregistered item saved in the count only."});
 }catch(e){try{await db?.rollback()}catch{}return res.status(503).json({status:"error",message:"Could not save the unregistered item."});}finally{db?.release();}
});
router.delete("/:id/unregistered/:entryId",async(req,res)=>{
 const id=idNum(req.params.id),eid=idNum(req.params.entryId);if(!id||!eid)return res.status(400).json({status:"error",message:"Invalid count or entry."});
 let db;try{await ready();db=await pool.getConnection();await db.beginTransaction();const s=await session(db,id,storeId(req),actor(req),{lock:true,ownerOnly:true});if(!s||s.status!=="draft"){await db.rollback();return res.status(409).json({status:"error",message:"Only an owned draft may remove an unregistered entry."});}
 const [r]=await db.query("DELETE FROM spare_parts_blind_count_evidence WHERE count_id=? AND id=? AND product_id IS NULL AND status='unregistered'",[id,eid]);if(r.affectedRows!==1){await db.rollback();return res.status(404).json({status:"error",message:"Entry not found."});}
 await db.commit();return res.json({status:"success",message:"Draft entry removed. Live stock was not changed."});
 }catch(e){try{await db?.rollback()}catch{}return res.status(503).json({status:"error",message:"Could not remove draft entry."});}finally{db?.release();}
});
router.get("/:id",async(req,res)=>{
 try{
  await ready();const id=idNum(req.params.id);if(!id)return res.status(400).json({status:"error",message:"Invalid stock-count ID."});
  const s=await session(pool,id,storeId(req),actor(req));
  if(!s)return res.status(404).json({status:"error",message:"Stock count was not found in this store."});
  const all=await items(pool,id);
  const reveal=s.status!=="draft";
  const evidence=await evidenceService.getEvidence(pool,id),context=await evidenceService.getContext(pool,id);
  const owner=ownsCount(s,actor(req));
  const result={status:"success",session:{id:s.id,title:s.title,status:s.status,is_owner:owner,created_by_name:s.created_by_name,can_edit:owner&&!reveal,can_manage_sharing:owner&&reveal,created_at:s.created_at,submitted_at:s.submitted_at,reviewed_at:s.reviewed_at,review_notes:s.review_notes},items:all.map(x=>view(x,reveal,canViewProductCost(req.user),Boolean(context))),context,evidence,progress:{total:all.length,counted:all.filter(x=>x.counted_qty!==null).length}};
  if(reveal){
    const canReview=canReviewBlindCount(s,req.user?.role,actor(req));
    Object.assign(result.session,{
      submitted_by_name:s.submitted_by_name,reviewed_by_name:s.reviewed_by_name,
      can_review:canReview,
      review_mode:s.status==="reviewed"?storedReviewMode(s):canReview?(isSelfReview(s,actor(req))?"self":"independent"):null
    });
    result.quantity_analysis=evidenceService.quantityAnalysis(all,evidence,Boolean(context));
    if(!context&&canViewProductCost(req.user))result.analysis=analyzeLines(all);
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
  for(const row of list){
    const [result]=await db.query("UPDATE spare_parts_blind_count_items SET counted_qty=?,counted_by=?,counted_at=NOW() WHERE count_id=? AND product_id=?",
      [row.counted_qty===null?null:Number(row.counted_qty),actor(req),id,Number(row.product_id)]);
    if(result.affectedRows!==1)throw Object.assign(new Error("Unknown product or stale session."),{statusCode:409});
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
  if(!eligible.length||(await evidenceService.getContext(db,id)&&!["admin","auditor"].includes(String(eligible[0].role).toLowerCase()))){await db.rollback();return res.status(403).json({status:"error",message:"This user is not eligible to view stock counts in this store."})}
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
  const all=await items(pool,id);
  const context=await evidenceService.getContext(pool,id),evidence=await evidenceService.getEvidence(pool,id);
  if(req.query.format==="quantity-csv"){
   const a=evidenceService.quantityAnalysis(all,evidence,Boolean(context));
   const escapeCell=v=>{let q=String(v??"");if(/^[\s]*[=+@-]/.test(q)&&typeof v!=="number")q="'"+q;return '"'+q.replace(/"/g,'""')+'"';};
   const rows=[["Product ID","Product","Category","Size","System quantity","Physical quantity","Difference","Evidence status","Printed quantity","Reference difference","Source","Page","Row"],
   ...a.lines.map(x=>[x.product_id,x.name,x.category,x.size,x.expected,x.actual,x.variance,x.evidence_status,x.printed_qty,x.reference_difference]),
   [],["Source evidence (all entries)"],...evidence.map(x=>[x.product_id,x.name,x.category,x.size,null,x.counted_qty,null,x.status,x.printed_qty,null,x.source,x.page,x.row]),[],["Products created after cutoff — current recorded quantity (not historical)"],...(context?.later_products||[]).map(x=>[x.product_id,x.name,x.category,x.size,x.quantity,null,null,"Created after cutoff"])];
   res.setHeader("Content-Type","text/csv; charset=utf-8");res.setHeader("Content-Disposition",'attachment; filename="chalin03-stock-quantity-'+id+'.csv"');return res.send("\ufeff"+rows.map(row=>row.map(escapeCell).join(",")).join("\r\n"));
  }
  const quantityFormat=quantityReportFormat(req.query.format);
  if(quantityFormat){
   const {sendAuditExport}=require("../services/sparePartsAuditExportService");
   return await sendAuditExport(res,buildQuantityReport(s,all,evidence,context,quantityFormat,req.user?.full_name||req.user?.username));
  }
  if(context||!canViewProductCost(req.user))return res.status(403).json({status:"error",message:"Use the reconciliation PDF, Word, Excel or CSV. Restricted valuation reports require permission and verified opening prices."});
  return await exportCount(res,s,all,req.query.format,req.user?.full_name||req.user?.username);
 }catch(e){console.error("Stock count export",e);if(res.headersSent)return;return res.status(503).json({status:"error",message:"Could not prepare the variance export."})}
});
module.exports=router;


