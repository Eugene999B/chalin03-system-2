"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {
 canChangeMasterPriceDirectly,normalizePrice,priceSnapshot,
 proposedPriceSnapshot,validatePriceChange,changedPriceFields
}=require("../services/productPriceApprovalPolicy");
const {actionRoute}=require("../services/operationalApprovalService");
const root=path.resolve(__dirname,"../..");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");

test("verified owner and Boss are the only generic direct master price authorities",async()=>{
 assert.equal(await canChangeMasterPriceDirectly({role:"manager"}),false);
 assert.equal(await canChangeMasterPriceDirectly({role:"cashier"}),false);
 assert.equal(await canChangeMasterPriceDirectly({role:"staff"}),false);
 assert.equal(await canChangeMasterPriceDirectly({role:"auditor"}),false);
 assert.equal(await canChangeMasterPriceDirectly({id:1,username:"admin",role:"admin"}),true);
 const db={query:async()=>[[{id:57,full_name:"Agyapong Charles",role:"admin",is_active:1}]]};
 assert.equal(await canChangeMasterPriceDirectly({id:57,username:"boss",role:"admin"},db),true);
 assert.equal(await canChangeMasterPriceDirectly({id:58,username:"another_admin",role:"admin"},db),false);
});

test("old and proposed price values retain exact two-decimal GHS precision",()=>{
 for(const v of ["-1","1.001","abc",null,undefined,{},NaN,Infinity])assert.equal(normalizePrice(v),null);
 assert.equal(normalizePrice("125.40"),"125.40");
 assert.equal(normalizePrice(0),"0.00");
 const current={cost_price:"60.00",selling_price:"105.00"};
 assert.deepEqual(priceSnapshot(current),current);
 assert.deepEqual(proposedPriceSnapshot(current,{selling_price:115}),{
   cost_price:"60.00",selling_price:"115.00"
 });
 assert.deepEqual(changedPriceFields(current,{cost_price:"60.00",selling_price:"115.00"}),["selling_price"]);
 assert.equal(validatePriceChange({product:current,values:{selling_price:105}}).code,"PRODUCT_PRICE_UNCHANGED");
});

test("approved price action targets only signed master-price execution endpoint",()=>{
 assert.deepEqual(actionRoute({approval_kind:"product_price_change",entity_id:200}),
   {method:"POST",path:"/api/products/200/approved-price"});
 assert.equal(actionRoute({approval_kind:"product_price_change",entity_id:"abc"}),null);
 const priceRoutes=read("backend/routes/productPriceApprovalRoutes.js");
 const bootstrap=read("backend/server.js");
 assert.match(priceRoutes,/operationalApprovalExecutionMiddleware,applyApprovedPrice/);
 assert.match(priceRoutes,/PRICE_APPROVAL_EXECUTION_REQUIRED/);
 assert.match(priceRoutes,/FOR UPDATE/);
 assert.match(priceRoutes,/STALE_PRICE_APPROVAL/);
 assert.match(priceRoutes,/execution_status='executed'/);
 assert.match(priceRoutes,/hashPayload\(payload\)/);
 assert.match(priceRoutes,/price_fields:changed/);
 assert.match(priceRoutes,/PRICE_CHANGE_REASON_REQUIRED/);
 assert.match(bootstrap,/sparePartsBoundary, productPriceApprovalRoutes/);
 assert.doesNotMatch(bootstrap,/sparePartsBoundary, operationalApprovalExecutionMiddleware, productPriceApprovalRoutes/);
});

test("manager product editor, purchasing and restock cannot overwrite master prices",()=>{
 const products=read("backend/routes/productRoutes.js");
 const purchases=read("backend/routes/purchaseRoutes.js");
 assert.match(products,/cost_price = CASE WHEN \? THEN \? ELSE cost_price END/);
 assert.match(products,/selling_price = CASE WHEN \? THEN \? ELSE selling_price END/);
 assert.match(products,/PRICE_CHANGE_REASON_REQUIRED/);
 assert.match(products,/RESTOCK_MASTER_COST_NEEDS_APPROVAL/);
 assert.match(products,/DIRECT_PRODUCT_MASTER_PRICE_CHANGE/);
 assert.match(purchases,/cost_price=CASE WHEN \? THEN \? ELSE cost_price END/);
});

test("auditors may observe eligible store approvals; administrators review protected pricing",()=>{
 const approval=read("backend/routes/operationalApprovalRoutes.js");
 const service=read("backend/services/operationalApprovalService.js");
 assert.match(approval,/REVIEWER_NOT_AUTHORIZED/);
 assert.match(service,/AUDIT_VISIBLE_KINDS/);
 assert.match(approval,/canReviewOperationalKind/);
 assert.match(approval,/requireEmployee/);
 assert.match(service,/priceReviewSessionVerified/);
 assert.match(service,/userCanAccessBranch/);
 assert.match(service,/SELF_APPROVAL_FORBIDDEN/);
 assert.match(service,/bcrypt\.compare/);
});


test("spare parts price requests use a legacy-compatible area and retain the exact independent approval payload",async()=>{
 const {queuePriceRequest}=require("../routes/productPriceApprovalRoutes");
 const schema=read("database/schema.sql");
 const areaDefinition=/request_area ENUM\(([\s\S]*?)\) NOT NULL/.exec(schema)[1];
 const areas=[...areaDefinition.matchAll(/'([^']+)'/g)].map(m=>m[1]);
 let inserted,updatedProduct=false;
 const connection={query:async(sql,args)=>{
   if(sql.includes("information_schema.COLUMNS"))return [[{ready:6}]];
   if(sql.includes("SELECT id FROM audit_unlock_requests")||sql.includes("SELECT *")&&sql.includes("audit_unlock_requests"))return [[]];
   if(sql.includes("INSERT INTO audit_unlock_requests")){
     assert.ok(areas.includes(args[2]),"request area must exist in base schema");
     inserted=args;
     return [{insertId:901}];
   }
   if(sql.includes("UPDATE products"))updatedProduct=true;
   return [{insertId:0,affectedRows:1}];
 }};
 const product={id:82,branch_id:1,name:"Tread Locker",cost_price:"22.00",selling_price:"50.00"};
 const after=validatePriceChange({product,values:{cost_price:"22.00",selling_price:"25.00"}}).after;
 const result=await queuePriceRequest({user:{id:17,branch_id:1,role:"manager",full_name:"Test Manager"}},connection,product,after,"HUGE SELLING PRICE MARGIN");
 assert.equal(result.request.id,901);
 assert.equal(inserted[2],"stock");
 assert.equal(inserted[6],"product_price_change");
 assert.equal(inserted[7],"product");
 assert.equal(inserted[8],82);
 assert.deepEqual(JSON.parse(inserted[10]).after,{cost_price:"22.00",selling_price:"25.00"});
 assert.equal(updatedProduct,false);
});


test("only a matching active MFA session can replace repeated verification for price decisions",async()=>{
 const {priceReviewSessionVerified}=require("../services/operationalApprovalService");
 const req={user:{id:17,session_id:"verified-session",login_method:"authenticator",workspace_code:"spare_parts"}};
 let calls=0;
 const db={query:async(sql,args)=>{calls++;assert.match(sql,/revoked_at IS NULL AND expires_at>UTC_TIMESTAMP/);assert.deepEqual(args,["verified-session",17]);return [[{login_method:"authenticator"}]];}};
 assert.equal(await priceReviewSessionVerified(db,req,"product_price_change"),true);
 assert.equal(await priceReviewSessionVerified(db,req,"sale_void"),false);
 assert.equal(await priceReviewSessionVerified(db,{user:{...req.user,login_method:"username"}},"product_price_change"),false);
 assert.equal(await priceReviewSessionVerified(db,{user:{...req.user,workspace_code:"equipment_finance"}},"product_price_change"),false);
 assert.equal(calls,1);
 assert.equal(await priceReviewSessionVerified({query:async()=>[[]]},req,"product_price_change"),false);
 assert.equal(await priceReviewSessionVerified({query:async()=>[[{login_method:"passkey"}]]},req,"product_price_change"),false);
});

test("price execution runs server-side with exact stored payload and single-use token, without loopback",async()=>{
 const {executeApprovedPrice}=require("../routes/productPriceApprovalRoutes");
 const {hashPayload}=require("../services/operationalApprovalService");
 const crypto=require("node:crypto");
 const token="a".repeat(64);
 const payload={product_id:82,before:{cost_price:"22.00",selling_price:"50.00"},after:{cost_price:"22.00",selling_price:"25.00"}};
 const approval={id:88,branch_id:1,entity_id:82,requested_by:17,reviewed_by:1,status:"approved",execution_status:"executing",approval_kind:"product_price_change",approval_payload_json:JSON.stringify(payload),approval_payload_hash:hashPayload(payload),execution_token_hash:crypto.createHash("sha256").update(token).digest("hex")};
 let writes=0,commits=0,livePrices=payload.before;
 const connection={beginTransaction:async()=>{},commit:async()=>{commits++;},rollback:async()=>{},release:()=>{},query:async(sql,args)=>{
   if(sql.includes("FROM audit_unlock_requests"))return [[approval]];
   if(sql.includes("FROM products"))return [[{id:82,branch_id:1,name:"Tread Locker",...livePrices}]];
   if(sql.startsWith("UPDATE products")){assert.deepEqual(args,["22.00","25.00",82,1]);writes++;}
   if(sql.includes("SET execution_status='executed'"))approval.execution_status="executed";
   return [{insertId:1,affectedRows:1}];
 }};
 const input={req:{user:{id:1},headers:{}},branchId:1,productId:82,approvalId:88,approvedBy:1,executionToken:token,dbPool:{getConnection:async()=>connection}};
 await assert.rejects(executeApprovedPrice({...input,executionToken:"b".repeat(64)}),{code:"INVALID_PRICE_APPROVAL"});
 assert.equal(writes,0);
 const result=await executeApprovedPrice(input);
 assert.deepEqual(result.new_prices,payload.after);
 assert.equal(writes,1);
 assert.equal(commits,1);
 await assert.rejects(executeApprovedPrice(input),{code:"INVALID_PRICE_APPROVAL"});
 assert.equal(writes,1);
 approval.execution_status="executing";livePrices=payload.after;
 const duplicate=await executeApprovedPrice(input);
 assert.equal(duplicate.already_applied,true);
 assert.equal(writes,1);
 approval.execution_status="executing";livePrices={cost_price:"22.00",selling_price:"29.00"};
 await assert.rejects(executeApprovedPrice(input),{code:"STALE_PRICE_APPROVAL"});
 assert.equal(writes,1);
 const route=read("backend/routes/operationalApprovalRoutes.js");
 assert.match(route,/if\(claimed.request.approval_kind==="product_price_change"\)[\s\S]*?await executeApprovedPrice/);
 assert.ok(route.indexOf("await executeApprovedPrice")<route.indexOf("await fetch(url"));
});


test("manager direct price change is store scoped, audited and alerts verified boss without approval",async()=>{
 const {applyManagerPrice,notifyManagerPriceOwner}=require("../routes/productPriceApprovalRoutes");
 const product={id:82,branch_id:1,name:"Tread Locker",cost_price:"22.00",selling_price:"50.00"};
 const req={user:{id:17,role:"manager",branch_id:1,full_name:"Test Manager"},headers:{}};
 const calls=[];
 const connection={query:async(sql,args)=>{calls.push({sql,args});if(sql.includes("FROM users"))return [[{id:57,full_name:"Agyapong Charles",role:"admin",is_active:1}]];return [{insertId:1,affectedRows:1}];}};
 const input={req,connection,product,after:{cost_price:"22.00",selling_price:"25.00"},reason:"Market price correction"};
 await assert.rejects(applyManagerPrice({...input,product:{...product,branch_id:2}}),{code:"MANAGER_PRICE_SCOPE"});
 await assert.rejects(applyManagerPrice({...input,req:{user:{...req.user,role:"staff"}}}),{code:"MANAGER_PRICE_SCOPE"});
 assert.equal(calls.length,0);
 const change=await applyManagerPrice(input);
 assert.deepEqual(calls.find(x=>x.sql.startsWith("UPDATE products")).args,["22.00","25.00",82,1]);
 const alert=calls.find(x=>x.sql.startsWith("INSERT INTO notifications"));
 assert.equal(alert.args[2],57);
 assert.match(alert.args[4],/Test Manager.*Tread Locker.*50.00.*25.00/);
 assert.equal(calls.some(x=>x.sql.includes("INSERT INTO audit_unlock_requests")),false);
 assert.deepEqual(calls.filter(x=>x.sql.startsWith("INSERT INTO notifications")&&x.sql.includes("target_role")).map(x=>x.args[2]),["admin","auditor"]);
 const status=await notifyManagerPriceOwner(change,async data=>{assert.equal(data.ownerOnly,true);assert.equal(data.branchId,1);assert.match(data.message,/25.00/);return {status:"accepted"};});
 assert.deepEqual(status,{in_app:"recorded",sms:"accepted"});
 assert.equal((await notifyManagerPriceOwner(change,async()=>{throw Error("network");})).sms,"unknown");
});

test("manager refund alerts target verified Boss, admins and auditors; SMS deduplicates and reports partial submission",async()=>{
 const {recordManagerRefundAlerts,notifyRefundChange}=require("../services/priceChangeStakeholderSms");
 const boss={id:57,full_name:"Agyapong Charles",role:"admin",is_active:1,phone:"0241234567"};
 const calls=[];const db={query:async(sql,args)=>{calls.push({sql,args});if(sql.includes("LOWER(TRIM(full_name))"))return [[boss]];if(sql.includes("SELECT DISTINCT"))return [[boss,{id:20,role:"admin",phone:"0201234567"},{id:21,role:"auditor",phone:"0271234567"}]];return [{affectedRows:1}];}};
 const change={branchId:1,actorId:17,reference:"manager-refund-5",title:"Manager refund",message:"Test Manager refunded GHS 25.00. Receipt Test-1.",metadata:{return_id:5,manager_id:17}};
 await recordManagerRefundAlerts(db,change);
 const alerts=calls.filter(x=>x.sql.startsWith("INSERT INTO notifications"));
 assert.equal(alerts[0].args[2],57);
 assert.deepEqual(alerts.slice(1).map(x=>x.args[2]),["admin","auditor"]);
 const sends=[];const status=await notifyRefundChange(change,db,async(args)=>{sends.push(args);return {ok:sends.length!==2};});
 assert.equal(sends.length,3);assert.equal(status.status,"partial");assert.equal(status.submitted,2);assert.match(sends[0].message,/REFUND ALERT: Test Manager refunded/);
 await assert.rejects(recordManagerRefundAlerts({query:async()=>[[]]},change),{code:"REFUND_ALERT_OWNER_UNVERIFIED"});
});
