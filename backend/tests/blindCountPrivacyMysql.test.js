"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {pool}=require("../config/db");
const router=require("../routes/sparePartsBlindCountRoutes");
const access=require("../services/sparePartsBlindCountAccess");
const {applyAndVerify}=require("../scripts/runBlindCountPrivacyMigration");

test("disposable MySQL: real owner-scoped reads, grants, revocation and idempotent schema",{skip:process.env.CHALIN03_BLIND_COUNT_DISPOSABLE_MYSQL!=="true",timeout:60000},async t=>{
 // This test can only connect to the fixed disposable CI fixture, never runtime DB credentials.
 const mysql=require("mysql2/promise");
 const db=mysql.createPool({host:"127.0.0.1",port:3306,user:"credit_ci",password:"credit_ci_fixture",database:"credit_ci_fixture",timezone:"Z"});
 try{
  const connection=await db.getConnection();
  try{
   await applyAndVerify(connection,"credit_ci_fixture");
   await applyAndVerify(connection,"credit_ci_fixture");
  }finally{connection.release()}
  const [first]=await db.query("INSERT INTO spare_parts_blind_counts(branch_id,title,status,created_by) VALUES(1,'Private CI draft','draft',2)");
  const [second]=await db.query("INSERT INTO spare_parts_blind_counts(branch_id,title,status,created_by,submitted_by,submitted_at) VALUES(1,'Private CI submitted','submitted',2,2,NOW())");
  const [third]=await db.query("INSERT INTO spare_parts_blind_counts(branch_id,title,status,created_by,submitted_by,submitted_at) VALUES(2,'Other store CI count','submitted',2,2,NOW())");
  for(const id of [first.insertId,second.insertId,third.insertId])await db.query("INSERT INTO spare_parts_blind_count_items(count_id,product_id,product_name,expected_qty,unit_cost,unit_price,counted_qty) VALUES(?,1,'CI part',10,100,150,8)",[id]);
  t.mock.method(pool,"query",(...args)=>db.query(...args));
  t.mock.method(pool,"getConnection",()=>db.getConnection());
  t.mock.method(access,"eligibleCountViewers",async()=>[{user_id:3,name:"CI Viewer",role:"admin"}]);
  async function request(method,path,{id=2,role="manager",branch=1,countId=second.insertId,viewer=3,body={}}={}){
   const handler=router.stack.find(l=>l.route?.path===path&&l.route.methods[method]).route.stack[0].handle;
   let code=200,payload;
   const req={user:{id,role,branch_id:branch},body,params:{id:String(countId),userId:String(viewer)},query:{}};
   const res={status(value){code=value;return this},json(value){payload=value;return this}};
   await handler(req,res);return {code,payload};
  }
  let r=await request("get","/");assert.deepEqual(new Set(r.payload.sessions.map(x=>Number(x.id))),new Set([first.insertId,second.insertId]));
  r=await request("get","/",{id:3,role:"admin"});assert.equal(r.payload.sessions.length,0);
  assert.equal((await request("get","/:id",{id:3,role:"admin",countId:first.insertId})).code,404);
  assert.equal((await request("get","/:id",{id:3,role:"admin"})).code,404);
  assert.equal((await request("get","/:id",{countId:third.insertId})).code,404);
  assert.equal((await request("put","/:id/access/:userId",{countId:first.insertId})).code,409);
  assert.equal((await request("put","/:id/access/:userId")).code,200);
  assert.equal((await request("put","/:id/access/:userId")).code,200);
  const [[active]]=await db.query("SELECT COUNT(*) AS n FROM spare_parts_blind_count_shares WHERE count_id=? AND revoked_at IS NULL",[second.insertId]);
  assert.equal(Number(active.n),1);
  r=await request("get","/",{id:3,role:"admin"});assert.deepEqual(r.payload.sessions.map(x=>Number(x.id)),[second.insertId]);
  r=await request("get","/:id",{id:3,role:"admin"});assert.equal(r.payload.session.is_owner,false);assert.equal(r.payload.items[0].expected_qty,10);
  assert.equal((await request("get","/:id/access",{id:3,role:"admin"})).code,404);
  assert.equal((await request("post","/:id/review",{id:3,role:"admin",body:{notes:"Checked submitted evidence"}})).code,200);
  assert.equal((await request("delete","/:id/access/:userId")).code,200);
  assert.equal((await request("get","/:id",{id:3,role:"admin"})).code,404);
  r=await request("get","/",{id:3,role:"admin"});assert.equal(r.payload.sessions.length,0);
  const [[row]]=await db.query("SELECT status,reviewed_by FROM spare_parts_blind_counts WHERE id=?",[second.insertId]);
  assert.equal(row.status,"reviewed");assert.equal(row.reviewed_by,3);
  // Disposable fixture: a posted sale changes products.quantity. The blind
  // count reads that committed movement without changing the recorded stock.
  const [product]=await db.query("INSERT INTO products(branch_id,name,quantity,cost_price,selling_price) VALUES(1,'Movement test part',10,100,150)");
  const pid=product.insertId;
  const [moving]=await db.query("INSERT INTO spare_parts_blind_counts(branch_id,title,status,created_by) VALUES(1,'Movement fixture','draft',2)");
  const cid=moving.insertId;
  await db.query("INSERT INTO spare_parts_blind_count_items(count_id,product_id,product_name,expected_qty,unit_cost,unit_price) VALUES(?,?,'Movement test part',10,100,150)",[cid,pid]);
  const save=qty=>request("put","/:id/entries",{countId:cid,body:{entries:[{product_id:pid,counted_qty:qty}]}});
  const read=()=>request("get","/:id",{countId:cid});
  assert.equal((await save(10)).code,200);
  await db.query("UPDATE products SET quantity=quantity-3 WHERE id=?",[pid]);
  r=await read();assert.equal(r.payload.items[0].counted_qty,10);assert.equal(r.payload.items[0].adjusted_counted_qty,7);assert.equal(r.payload.items[0].recorded_movement_since_save,-3);assert.equal(r.payload.items[0].system_qty_at_save,undefined);assert.equal(r.payload.items[0].system_qty_now,undefined);
  r=await read();assert.equal(r.payload.items[0].adjusted_counted_qty,7,"reads must never apply a sale twice");
  await db.query("UPDATE products SET quantity=quantity+1 WHERE id=?",[pid]);
  assert.equal((await read()).payload.items[0].adjusted_counted_qty,8);
  assert.equal((await save(8)).code,200);
  await db.query("UPDATE products SET quantity=quantity-2 WHERE id=?",[pid]);
  assert.equal((await request("post","/:id/submit",{countId:cid})).code,200);
  r=await read();assert.equal(r.payload.analysis.lines[0].raw_physical,8);assert.equal(r.payload.analysis.lines[0].actual,6);assert.equal(r.payload.analysis.lines[0].variance,0);
  await db.query("UPDATE products SET quantity=quantity-1 WHERE id=?",[pid]);
  r=await read();assert.equal(r.payload.analysis.lines[0].actual,6,"submitted count must stay frozen");
  const [[current]]=await db.query("SELECT quantity FROM products WHERE id=?",[pid]);assert.equal(current.quantity,5);

 }finally{await db.end()}
});
