"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {canViewProductCost,redactProductCost,restrictedProductCostRoute,installProductCostPrivacy}=require("../security/productCostPrivacy");
const staff={role:"staff",workspace_role:"admin",workspace_code:"spare_parts"};
const manager={role:"manager",workspace_code:"spare_parts"};
const admin={role:"admin",workspace_code:"spare_parts"};
const req=(path,method="GET",body={},user=staff)=>({originalUrl:path,method,body,user});
test("access is based only on verified global role",()=>{
  assert.equal(canViewProductCost(admin),true);
  assert.equal(canViewProductCost(manager),true);
  for(const role of ["auditor","staff","cashier"]) assert.equal(canViewProductCost({role,workspace_role:"admin",is_original_system_administrator:true}),false);
});
test("products and nested sales cannot reveal cost or derived margin",()=>{
  const source={product:{id:1,quantity:12,cost_price:"123",selling_price:"456",margin:333},summary:{total_cost:123,net_profit:333,stockCostValue:123},rows:[{cost_price_at_sale:123,unitCost:123,line_total:456}]};
  assert.deepEqual(redactProductCost(source),{product:{id:1,quantity:12,selling_price:"456"},summary:{},rows:[{line_total:456}]});
  assert.equal(source.product.cost_price,"123");
});
test("historical approval and notification payloads and text are stripped",()=>{
  const data=redactProductCost({approval_kind:"product_price_change",message:"cost GHS 123 → GHS 456",approval_payload_hash:"private",metadata_json:JSON.stringify({before:{cost_price:123,selling_price:200},after:{cost_price:456,selling_price:500}})});
  assert.ok(!JSON.stringify(data).includes("123"));
  assert.deepEqual(JSON.parse(data.metadata_json),{before:{selling_price:200},after:{selling_price:500}});
  assert.equal(data.approval_payload_hash,undefined);
});
test("purchase invoices and approval totals cannot reconstruct unit cost",()=>{
  assert.deepEqual(redactProductCost({purchases:[{purchase_id:12,quantity:2,total_amount:200,balance:100,amount_paid:100,items:[{cost_price:100,line_total:200,quantity:2}]}]}),{purchases:[{purchase_id:12,quantity:2,items:[{quantity:2}]}]});
  assert.deepEqual(redactProductCost({approval_kind:"purchase_create",approval_amount:200,approval_payload:{total_amount:200,items:[{cost_price:100,quantity:2}]}}),{approval_kind:"purchase_create",approval_payload:{items:[{quantity:2}]}});
});
test("new creation accepts cost, existing edits reject it; selling edits remain allowed",()=>{
  assert.equal(restrictedProductCostRoute(req("/api/products","POST",{cost_price:123})),false);
  assert.equal(restrictedProductCostRoute(req("/api/products/1","PUT",{cost_price:123})),true);
  assert.equal(restrictedProductCostRoute(req("/api/products/1","PUT",{selling_price:456})),false);
  assert.equal(restrictedProductCostRoute(req("/api/products/1/price-change-request","POST",{cost_price:123})),true);
  assert.equal(restrictedProductCostRoute(req("/api/products/1/restock","POST",{update_cost_price:true})),true);
  assert.equal(restrictedProductCostRoute(req("/api/products/1","PUT",{cost_price:123},admin)),false);
  assert.equal(restrictedProductCostRoute(req("/api/products/1","PUT",{cost_price:123},manager)),true);
  assert.equal(restrictedProductCostRoute(req("/api/products/1","GET",{},manager)),false);
  assert.equal(restrictedProductCostRoute(req("/api/purchases/1/pay","POST",{},manager)),true);
});
test("safe exports retain selling price; alternate cost-bearing reports are restricted",()=>{
  for(const path of ["/api/exports/products?format=pdf","/api/exports/low-stock","/api/exports/sales"]) assert.equal(restrictedProductCostRoute(req(path)),false);
  for(const path of ["/api/exports/PRICE-CHANGES?format=xlsx","/api/exports/purchases","/api/exports/stock-ledger","/api/exports/business-intelligence/preview","/api/spare-parts/stock-counts/2/export","/api/reports/product-scope","/api/accounting-intelligence","/api/exports/unknown"]) {
    assert.equal(restrictedProductCostRoute(req(path)),true,path);
    assert.equal(restrictedProductCostRoute(req(path,"GET",{},admin)),false,path);
    assert.equal(restrictedProductCostRoute(req(path,"GET",{},manager)),!path.startsWith("/api/spare-parts/stock-counts/"),path);
  }
});
test("authenticated response wrapper is idempotent, private and role-specific",()=>{
  const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},json(body){return body;}});
  const data={cost_price:100,selling_price:200};
  const a=response(),b=response(),c=response();
  installProductCostPrivacy(req("/api/products/1"),a);
  installProductCostPrivacy(req("/api/products/1"),a);
  installProductCostPrivacy(req("/api/products/1","GET",{},admin),b);
  installProductCostPrivacy(req("/api/products/1","GET",{},manager),c);
  assert.deepEqual(a.json(data),{selling_price:200});
  assert.deepEqual(b.json(data),data);
  assert.deepEqual(c.json(data),data);
  assert.equal(a.headers["Cache-Control"],"private, no-store");
  assert.equal(b.headers["Cache-Control"],"private, no-store");
});

test("product list and detail retain the actual selling price for each authenticated role",()=>{
  const rows=[{id:1,selling_price:"1250.50",cost_price:"600.00"},{id:2,selling_price:"0.00",cost_price:"0.00"}];
  for(const user of [admin,manager,staff,{role:"auditor",workspace_code:"spare_parts"}]) {
    for(const [path,data] of [["/api/products",{products:rows}],["/api/products/1",{product:rows[0]}]]) {
      const response={setHeader(){},json(body){return body;}};
      const request=req(path,"GET",{},user);
      assert.equal(restrictedProductCostRoute(request),false);
      installProductCostPrivacy(request,response);
      const body=response.json(data);
      for(const row of body.products||[body.product]) {
        assert.equal(row.selling_price,rows[row.id-1].selling_price);
        assert.equal(row.cost_price,canViewProductCost(user)?rows[row.id-1].cost_price:undefined);
      }
    }
  }
  assert.equal(restrictedProductCostRoute(req("/api/products/1/price-change-request","POST",{cost_price:1},manager)),true);
  assert.equal(restrictedProductCostRoute(req("/api/products/1/price-change-request","POST",{selling_price:20},manager)),false);
});
