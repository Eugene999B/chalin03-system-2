"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {buildScopedFinance}=require("../services/productScopeFinanceMath");
test("mixed receipt allocations never count debt twice and older debt payments use their own date",()=>{
 const receipts=[{sale_id:1,active:true,date:"2026-12-01",total:300,paid_lifetime:200,initial_paid_reconstructed:100,balance_lifetime:100,receipt:"A"},{sale_id:2,active:true,date:"2026-11-01",total:100,paid_lifetime:50,initial_paid_reconstructed:0,balance_lifetime:50,receipt:"B"}];
 const allLines=[{sale_id:1,source_line:1,date:"2026-12-01",receipt_amount:100,net:100},{sale_id:1,source_line:2,date:"2026-12-01",receipt_amount:200,net:200},{sale_id:2,source_line:3,date:"2026-11-01",receipt_amount:100,net:100}];
 const r=buildScopedFinance({receipts,allLines,eligibleLines:[allLines[0],allLines[2]],allocations:[{sale_id:1,amount:100,payment:"cash"}],payments:[{sale_id:1,amount:100,paid_at:"2026-12-02",payment_method:"cash"},{sale_id:2,amount:50,paid_at:"2026-12-02",payment_method:"momo"}],from:"2026-12-01",to:"2026-12-02",expenses:30,margin:60,refunds:10});
 assert.equal(r.totals.initial_collections,33.33);assert.equal(r.totals.debt_collections,83.33);assert.equal(r.totals.total_collections,116.66);assert.equal(r.totals.current_outstanding,33.33);assert.equal(r.totals.estimated_expenses,10);assert.equal(r.totals.estimated_net_profit,50);
});
test("missing linked receipt is unclassified instead of counted as spare parts cash",()=>{const r=buildScopedFinance({receipts:[],allLines:[],eligibleLines:[],allocations:[],payments:[{sale_id:99,amount:30,paid_at:"2026-12-02"}],expenses:0,margin:0,refunds:0});assert.equal(r.totals.debt_collections,0);assert.equal(r.totals.unclassified_debt,30);assert.equal(r.totals.estimated_net_profit,null);});
