"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {PassThrough}=require("node:stream");
const {once}=require("node:events");
const {pool}=require("../config/db");
const router=require("../routes/sparePartsBlindCountRoutes");
const access=require("../services/sparePartsBlindCountAccess");

function endpoint(method,path){
 return router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
}
async function call(method,path,{id=5,role="manager",branch=7,countId=21,viewerId=6,body={},format="csv"}={}){
 const req={user:{id,role,branch_id:branch,full_name:"Test user"},params:{id:String(countId),userId:String(viewerId)},body,query:{format}};
 let code=200,payload;
 const headers={},res=new PassThrough(),chunks=[];
 res.on("data",c=>chunks.push(Buffer.from(c)));
 res.setHeader=(key,value)=>{headers[key]=value;};
 res.status=value=>{code=value;return res;};
 res.json=value=>{payload=value;return res;};
 res.send=value=>{res.end(value);return res;};
 await endpoint(method,path)(req,res);
 if(res.writableEnded&&!res.writableFinished)await once(res,"finish");
 return {code,payload,bytes:Buffer.concat(chunks),headers};
}
const count=(id,owner,status="draft",branch=7)=>({id,branch_id:branch,created_by:owner,created_by_name:"Owner "+owner,submitted_by:status==="draft"?null:owner,status,title:"Private "+id,branch_code:"DEMO",branch_name:"Test Store",created_at:"2026-12-18T10:00:00Z",submitted_at:"2026-12-18T11:00:00Z"});
test("A count is visible only to its owner until submission and specific sharing; grants and revocations control every route",async t=>{
 const counts=new Map([[21,count(21,5)],[22,count(22,6)],[23,count(23,7,"submitted")],[24,count(24,5,"submitted",8)]]);
 const grants=[],writes=[];
 let itemReads=0,commits=0;
 const permitted=id=>[6,7].includes(Number(id));
 const active=(countId,viewer)=>grants.find(g=>g.count_id===Number(countId)&&g.viewer_id===Number(viewer)&&!g.revoked);
 const query=async(sql,args=[])=>{
   if(sql.startsWith("CREATE TABLE"))return [[]];
   if(sql.startsWith("SELECT c.id,c.title")){
    assert.match(sql,/c.created_by=\? OR \(c.status IN \('submitted','reviewed'\) AND EXISTS/);
    assert.match(sql,/sh.viewer_id=\? AND sh.revoked_at IS NULL/);
    const [owner,branch,ownerFilter,viewer]=args;
    assert.equal(owner,ownerFilter);assert.equal(owner,viewer);
    return [[...counts.values()].filter(c=>c.branch_id===branch&&(c.created_by===owner||(c.status!=="draft"&&active(c.id,viewer)))).map(c=>({...c,is_owner:Number(c.created_by===owner)}))];
   }
   if(sql.startsWith("SELECT c.*")){
    assert.match(sql,/WHERE c.id=\? AND c.branch_id=\?/);
    const c=counts.get(Number(args[0]));
    return [c&&c.branch_id===args[1]?[{...c}]:[]];
   }
   if(sql.startsWith("SELECT id FROM spare_parts_blind_count_shares"))return [active(...args)?[{id:1}]:[]];
   if(sql.startsWith("SELECT sh.viewer_id"))return [grants.filter(g=>g.count_id===args[0]&&!g.revoked).map(g=>({user_id:g.viewer_id,name:"Viewer "+g.viewer_id,role:"manager",granted_at:"2026-12-18T11:00:00Z"}))];
   if(sql.startsWith("INSERT INTO spare_parts_blind_count_shares")){
    assert.equal(args[2],counts.get(args[0]).created_by);
    grants.push({count_id:args[0],viewer_id:args[1],granted_by:args[2]});return [{affectedRows:1}];
   }
   if(sql.startsWith("UPDATE spare_parts_blind_count_shares")){
    const grant=active(args[1],args[2]);if(grant)grant.revoked=true;return [{affectedRows:grant?1:0}];
   }
   if(sql.includes("FROM spare_parts_blind_count_evidence WHERE")||sql.includes("FROM spare_parts_blind_count_context WHERE"))return [[]];
   if(sql.startsWith("SELECT i.*")){
    itemReads++;
    return [[{product_id:1,product_name:"Test part",expected_qty:10,counted_qty:8,unit_cost:100,unit_price:150,system_qty_at_submit:10}]];
   }
   if(sql.startsWith("UPDATE spare_parts_blind_count_items")){
    writes.push(sql);return [{affectedRows:1}];
   }
   if(sql.startsWith("UPDATE spare_parts_blind_counts SET status='submitted'")){
    const c=counts.get(args[1]);assert.equal(c.created_by,args[0]);c.status="submitted";c.submitted_by=args[0];writes.push(sql);return [{affectedRows:1}];
   }
   if(sql.startsWith("UPDATE spare_parts_blind_counts SET status='reviewed'")){
    const c=counts.get(args[2]);c.status="reviewed";c.reviewed_by=args[0];c.review_notes=args[1];writes.push(sql);return [{affectedRows:1}];
   }
   assert.fail("Unexpected query: "+sql);
 };
 t.mock.method(pool,"query",query);
 t.mock.method(pool,"getConnection",async()=>({query,beginTransaction:async()=>{},commit:async()=>{commits++},rollback:async()=>{},release:()=>{}}));
 t.mock.method(access,"eligibleCountViewers",async(db,branch,owner,viewer=null)=>{
   assert.equal(branch,7);assert.equal(owner,5);
   return (viewer===null?[6,7]:[viewer]).filter(permitted).map(user_id=>({user_id,name:"Viewer "+user_id,role:"manager"}));
 });
 const list=async id=>(await call("get","/",{id})).payload.sessions.map(c=>c.id);
 assert.deepEqual(await list(5),[21]);
 assert.deepEqual(await list(6),[22]);
 assert.deepEqual(await list(7),[23]);
 let r=await call("get","/:id");
 assert.equal(r.payload.session.is_owner,true);assert.equal(r.payload.session.can_edit,true);
 assert.equal(r.payload.items[0].expected_qty,undefined);
 assert.equal(r.payload.items[0].unit_cost,undefined);
 const before=itemReads;
 for(const role of ["admin","manager","auditor"]){
   assert.equal((await call("get","/:id",{id:6,role})).code,404);
   assert.equal((await call("get","/:id/export",{id:6,role})).code,404);
   assert.equal((await call("get","/:id/access",{id:6,role})).code,404);
 }
 assert.equal(itemReads,before);
 assert.equal((await call("put","/:id/access/:userId")).code,409);
 assert.equal((await call("put","/:id/entries",{id:6,body:{entries:[{product_id:1,counted_qty:1}]}})).code,404);
 assert.equal((await call("post","/:id/submit",{id:6})).code,404);
 assert.equal((await call("put","/:id/entries",{body:{entries:[{product_id:1,counted_qty:8}]}})).code,200);
 assert.equal((await call("post","/:id/submit")).code,200);
 assert.deepEqual(await list(6),[22]);
 assert.equal((await call("get","/:id",{id:6})).code,404);
 assert.equal((await call("post","/:id/review",{id:6,body:{notes:"Verified evidence"}})).code,404);
 assert.equal((await call("put","/:id/access/:userId",{viewerId:9})).code,403);
 assert.equal((await call("put","/:id/access/:userId",{id:6,viewerId:7})).code,404);
 assert.equal((await call("put","/:id/access/:userId")).code,200);
 assert.equal((await call("put","/:id/access/:userId")).code,200);
 assert.equal(grants.length,1,"duplicate grants are idempotent");
 assert.deepEqual(await list(6),[21,22]);
 assert.deepEqual(await list(7),[23]);
 assert.equal((await call("get","/:id",{id:6,branch:8})).code,404);
 r=await call("get","/:id",{id:6});
 assert.equal(r.payload.session.can_edit,false);
 assert.equal(r.payload.session.can_manage_sharing,false);
 assert.equal(r.payload.session.can_review,true);
 assert.equal(r.payload.items[0].expected_qty,10);
 assert.equal((await call("get","/:id",{id:6,role:"auditor"})).payload.session.can_review,false);
 assert.equal((await call("get","/:id/visibility",{id:6})).payload.accessible,true);
 r=await call("get","/:id/access");
 assert.deepEqual(r.payload.shared_with.map(u=>u.user_id),[6]);
 assert.deepEqual(r.payload.eligible_users.map(u=>u.user_id),[7]);
 // Shared users cannot modify the count, submit, reshare, inspect other grants, or revoke sharing.
 assert.equal((await call("put","/:id/entries",{id:6,body:{entries:[{product_id:1,counted_qty:99}]}})).code,404);
 assert.equal((await call("post","/:id/submit",{id:6})).code,404);
 assert.equal((await call("get","/:id/access",{id:6})).code,404);
 assert.equal((await call("put","/:id/access/:userId",{id:6,viewerId:7})).code,404);
 assert.equal((await call("delete","/:id/access/:userId",{id:6,viewerId:7})).code,404);
 assert.equal((await call("get","/:id/export",{id:6,format:"csv"})).code,200); // verified managers can see confidential financial exports
 r=await call("get","/:id/export",{id:6,format:"quantity-csv"});
 assert.equal(r.code,200);assert.ok(r.bytes.length>100);assert.doesNotMatch(r.bytes.toString(),/unit cost|profit|margin/i);
 assert.equal((await call("post","/:id/review",{id:6,role:"auditor",body:{notes:"Verified evidence"}})).code,403);
 // A selected manager can approve, but sharing can still be revoked and cannot change approval history.
 assert.equal((await call("post","/:id/review",{id:6,body:{notes:"Verified count evidence."}})).code,200);
 assert.equal(counts.get(21).reviewed_by,6);
 assert.equal((await call("delete","/:id/access/:userId")).code,200);
 assert.deepEqual(await list(6),[22]);
 assert.equal((await call("get","/:id/visibility",{id:6})).code,404);
 assert.equal((await call("get","/:id",{id:6})).code,404);
 assert.equal((await call("get","/:id/export",{id:6})).code,404);
 assert.equal((await call("post","/:id/review",{id:6,body:{notes:"Verified evidence"}})).code,404);
 assert.equal((await call("get","/:id")).payload.session.can_manage_sharing,true);
 assert.equal(counts.get(21).reviewed_by,6);
 assert.equal(writes.filter(sql=>sql.startsWith("UPDATE spare_parts_blind_counts SET status='reviewed'")).length,1);
 assert.ok(commits>0);
});

test("Share picker enforces existing branch, workspace, role and page permissions",async()=>{
 const users=[
  {id:6,username:"manager6",full_name:"Eligible manager",role:"manager",default_branch_id:7},
  {id:7,username:"auditor7",full_name:"Other branch auditor",role:"auditor",default_branch_id:8},
  {id:8,username:"auditor8",full_name:"Spare parts auditor",role:"auditor",default_branch_id:8,has_explicit_access:1},
  {id:9,username:"manager9",full_name:"Mining manager",role:"manager",default_branch_id:7},
  {id:10,username:"manager10",full_name:"Denied page",role:"manager",default_branch_id:7},
  {id:11,username:"staff11",full_name:"Sales employee",role:"staff",default_branch_id:7}
 ];
 const db={query:async(sql,args)=>{
   if(sql.startsWith("SELECT u.id,u.username")){
    assert.match(sql,/u.is_active=TRUE AND COALESCE\(u.is_login_locked,0\)=0/);
    assert.match(sql,/u.role IN \('admin','manager','auditor'\)/);
    assert.equal(args[0],7);assert.equal(args[1],5);
    return [users.filter(u=>args.length===2||u.id===args[2])];
   }
   if(sql.includes("category_assignment_status")&&sql.includes("FROM users"))return [[{primary_workspace_code:args[0]===9?"mining":"spare_parts",category_assignment_status:"assigned"}]];
   if(sql.includes("FROM user_permission_overrides"))return [args[0]===10?[{permission_code:access.COUNT_PERMISSION,effect:"deny"}]:[]];
   assert.fail(sql);
 }};
 assert.deepEqual((await access.eligibleCountViewers(db,7,5)).map(u=>u.user_id),[6,8]);
 assert.deepEqual(await access.eligibleCountViewers(db,7,5,9),[]);
 assert.deepEqual(await access.eligibleCountViewers(db,7,5,10),[]);
});

test("Private count schema is created by the guarded predeploy and never rewrites existing records",async()=>{
 const {SCHEMA,TABLES}=require("../services/sparePartsBlindCountSchema");
 const {applyAndVerify,assertBackup}=require("../scripts/runBlindCountPrivacyMigration");
 const runner=require("../scripts/runPublicCommerceProductionPredeploy");
 assert.ok(runner.MIGRATIONS.includes("runBlindCountPrivacyMigration.js"));
 assert.throws(()=>assertBackup({NODE_ENV:"production"}),/signed production backup/);
 const writes=[];
 const fields={
   spare_parts_blind_counts:["id","branch_id","status","created_by","submitted_by","reviewed_by"],
   spare_parts_blind_count_items:["count_id","product_id","counted_qty","expected_qty"],
   spare_parts_blind_count_shares:["id","count_id","viewer_id","granted_by","granted_at","revoked_by","revoked_at"],
   spare_parts_blind_count_context:["count_id","stock_date","source_kind","fingerprint","later_products_json"],
   spare_parts_blind_count_evidence:["id","count_id","product_id","source","page","evidence_position","status","printed_qty","counted_qty"]
 };
 const columns=Object.entries(fields).flatMap(([TABLE_NAME,v])=>v.map(COLUMN_NAME=>({TABLE_NAME,COLUMN_NAME})));
 const connection={query:async(sql,args)=>{
  if(sql==="SELECT DATABASE() AS name")return [[{name:"test_inventory"}]];
  if(sql.includes("GET_LOCK"))return [[{acquired:1}]];
  if(sql.startsWith("CREATE TABLE IF NOT EXISTS")){writes.push(sql);return [{}];}
  if(sql.includes("information_schema.COLUMNS")){assert.deepEqual(args,TABLES);return [columns];}
  if(sql.includes("information_schema.REFERENTIAL_CONSTRAINTS"))return [[{CONSTRAINT_NAME:"fk_blind_share_count"}]];
  if(sql.includes("RELEASE_LOCK"))return [[{}]];
  assert.fail(sql);
 }};
 await applyAndVerify(connection,"test_inventory");
 assert.deepEqual(writes,SCHEMA);
 assert.ok(writes.every(sql=>/^CREATE TABLE IF NOT EXISTS/.test(sql)&&!/(INSERT INTO|UPDATE spare_parts|DELETE FROM|DROP TABLE|TRUNCATE)/.test(sql)));
 await assert.rejects(()=>applyAndVerify(connection,"wrong_inventory"),/identity mismatch/);
});

