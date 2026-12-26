"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {pool}=require("../config/db");
const router=require("../routes/sparePartsBlindCountRoutes");
const {canReviewBlindCount,storedReviewMode}=require("../services/sparePartsBlindCountReviewPolicy");

const own={id:21,branch_id:7,created_by:5,submitted_by:5,status:"submitted"};
test("Only managers gain self-approval, while admin and staff restrictions remain",()=>{
 assert.equal(canReviewBlindCount(own,"manager",5),true);
 assert.equal(canReviewBlindCount(own,"manager",6),true);
 assert.equal(canReviewBlindCount({...own,created_by:6},"manager",5),true);
 assert.equal(canReviewBlindCount({...own,submitted_by:6},"manager",5),true);
 assert.equal(canReviewBlindCount(own,"admin",5),false);
 assert.equal(canReviewBlindCount(own,"admin",6),true);
 for(const role of ["auditor","staff","cashier",""])assert.equal(canReviewBlindCount(own,role,5),false);
 for(const status of ["draft","reviewed"])assert.equal(canReviewBlindCount({...own,status},"manager",5),false);
 assert.equal(canReviewBlindCount(own,"manager",null),false);
 assert.equal(storedReviewMode({...own,status:"reviewed",reviewed_by:5}),"self");
 assert.equal(storedReviewMode({...own,status:"reviewed",reviewed_by:6}),"independent");
 assert.equal(storedReviewMode({...own,status:"reviewed",reviewed_by:null}),"unknown");
});

function endpoint(method,path){
 return router.stack.find(layer=>layer.route?.path===path&&layer.route.methods[method]).route.stack[0].handle;
}
async function invoke(handler,role,id=5,branch=7,notes="Verified count and discrepancies."){
 const req={user:{id,role,branch_id:branch},params:{id:"21"},body:{notes}};
 let code=200,payload;
 const res={status(value){code=value;return this;},json(value){payload=value;return this;}};
 await handler(req,res);
 return {code,payload};
}

test("Stock count read and review endpoints allow manager self-approval without inventory writes",async t=>{
 let record={...own},writes=[],commits=0,rollbacks=0,releases=0;
 const query=async(sql,args)=>{
  if(sql.startsWith("CREATE TABLE"))return [[]];
  if(sql.startsWith("SELECT c.*")){
   assert.deepEqual(args,[21,args[1]]);
   assert.match(sql,/WHERE c.id=\? AND c.branch_id=\?/);
   return [args[1]===7?[{...record}]:[]];
  }
  if(sql.startsWith("SELECT id FROM spare_parts_blind_count_shares"))return [args[1]===6?[{id:1}]:[]];
  if(sql.includes("FROM spare_parts_blind_count_evidence WHERE")||sql.includes("FROM spare_parts_blind_count_context WHERE"))return [[]];
   if(sql.startsWith("SELECT i.*"))return [[]];
  if(sql.startsWith("UPDATE spare_parts_blind_counts")){
   assert.match(sql,/AND status='submitted'/);
   assert.deepEqual(args.slice(2),[21,7]);
   writes.push(sql);
   record={...record,status:"reviewed",reviewed_by:args[0],review_notes:args[1]};
   return [{affectedRows:1}];
  }
  assert.fail("Unexpected query: "+sql);
 };
 t.mock.method(pool,"query",query);
 t.mock.method(pool,"getConnection",async()=>({
  query,beginTransaction:async()=>{},commit:async()=>{commits++},rollback:async()=>{rollbacks++},release:()=>{releases++}
 }));
 const get=endpoint("get","/:id"),review=endpoint("post","/:id/review");
 let r=await invoke(get,"manager");
 assert.equal(r.payload.session.can_review,true);
 assert.equal(r.payload.session.review_mode,"self");
 r=await invoke(get,"admin");
 assert.equal(r.payload.session.can_review,false);
 r=await invoke(get,"manager",6);
 assert.equal(r.payload.session.review_mode,"independent");
 r=await invoke(review,"auditor");
 assert.equal(r.code,403);
 r=await invoke(review,"admin");
 assert.equal(r.code,403);
 r=await invoke(review,"manager",5,8);
 assert.equal(r.code,404);
 r=await invoke(review,"manager",5,7,"");
 assert.equal(r.code,400);
 record.status="draft";
 r=await invoke(review,"manager");
 assert.equal(r.code,409);
 record.status="submitted";
 r=await invoke(review,"manager");
 assert.equal(r.code,200);
 assert.equal(r.payload.review_mode,"self");
 assert.equal(record.reviewed_by,5);
 assert.equal(record.review_notes,"Verified count and discrepancies.");
 assert.equal(writes.length,1);
 assert.equal(commits,1);
 r=await invoke(get,"manager");
 assert.equal(r.payload.session.can_review,false);
 assert.equal(r.payload.session.review_mode,"self");
 r=await invoke(review,"manager");
 assert.equal(r.code,409);
 assert.equal(writes.length,1);
 assert.equal(rollbacks,4);
 assert.equal(releases,5);
});

