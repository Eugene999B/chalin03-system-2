"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {pool}=require("../config/db");
const sms=require("../services/smsService");
test("sales roles send stored customer receipts without gaining SMS Centre access",async t=>{
 const calls=[];
 t.mock.method(sms,"sendSms",async x=>{calls.push(x);return {status:"accepted",provider:"arkesel",providerMessageId:"test-only",success:true};});
 t.mock.method(pool,"execute",async(sql,args)=>{
  if(sql.includes("FROM sales s")){
   assert.equal(args[1],7);
   return [[...(args[0]===12?[{id:12,branch_id:7,customer_phone:"0240000000",receipt_number:"TEST-12",total:20,amount_paid:20,balance:0}]:[])]];
  }
  if(sql.includes("FROM sale_items"))return [[{product_name:"Part",quantity:1,line_total:20}]];
  return [{insertId:1,affectedRows:1}];
 });
 const router=require("../routes/smsRoutes");
 const receipt=router.stack.find(x=>x.route?.path==="/receipt/:saleId").route.stack;
 const custom=router.stack.find(x=>x.route?.path==="/custom").route?.stack;
 const result=()=>({code:200,status(n){this.code=n;return this;},json(body){this.body=body;return this;}});
 for(const role of ["staff","cashier","admin","manager"]){
  const req={user:{id:3,branch_id:7,role,effective_permissions:["spare_parts.sell"]},params:{saleId:"12"},headers:{"x-branch-id":"99"},query:{branch_id:99},body:{branch_id:99,phone:"0200000000",message:"Injected"}};
  let allowed=false;
  receipt[1].handle(req,result(),()=>{allowed=true});assert.equal(allowed,true);
  const res=result();await receipt.at(-1).handle(req,res,()=>{});
  assert.notEqual(res.code,403);assert.equal(calls.at(-1).to,"+233240000000");
  assert.ok(!calls.at(-1).message.includes("Injected"));
  const before=calls.length;req.params.saleId="99";
  const missing=result();await receipt.at(-1).handle(req,missing,()=>{});assert.equal(missing.code,404);assert.equal(calls.length,before);
  if(["staff","cashier"].includes(role)){
   const gate=router.stack.find(x=>x.route?.path==="/settings")?.route.stack;
   const denied=result();(custom||gate)[1].handle(req,denied,()=>assert.fail("SMS Centre access"));assert.equal(denied.code,403);
  }
 }
 for(const role of ["auditor","unknown"]){
  const res=result();receipt[1].handle({user:{role,branch_id:7,effective_permissions:["spare_parts.sell"]}},res,()=>assert.fail("Role allowed"));assert.equal(res.code,403);
 }
 const noStore=result();receipt[1].handle({user:{role:"staff",effective_permissions:["spare_parts.sell"]}},noStore,()=>assert.fail("No store"));assert.equal(noStore.code,403);
});
