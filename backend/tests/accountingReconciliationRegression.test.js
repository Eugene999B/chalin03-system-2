"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {buildProfitAndLoss,buildLedger}=require("../services/accountingIntelligenceService");
const sales={total_sales:95,total_discount:10,total_tax:5,total_paid:80,total_balance:15,at_sale_collected:40};
const expenses={total_expenses:10};
const purchases={total_purchases:25,amount_paid:20,payments_in_period:5};
const returns={total_return_amount:5};
const debts={new_debt_amount:55,debt_payments:40};
test("discount and tax are deducted once from invoice value",()=>{
 const r=buildProfitAndLoss({sales,expenses,purchases,returns,debts});
 assert.equal(r.gross_sales,100);
 assert.equal(r.net_sales,85);
 assert.equal(r.estimated_net_before_stock_cost,75);
 assert.equal(r.conservative_cash_position,60);
});
test("ledger does not double count later debt payments or unpaid balances",async()=>{
 const r=await buildLedger({sales,expenses,purchases,returns,debts,stockAdjustments:{decrease_quantity:100},stockTransfers:{total_received_quantity:500,total_dispatched_quantity:300}});
 assert.equal(r.rows.find(x=>x.account_code==="1000").debit,80);
 assert.equal(r.rows.find(x=>x.account_code==="1100").debit,55);
 assert.equal(r.rows.find(x=>x.account_code==="1200").credit,0);
 assert.deepEqual(r.stock_quantity_signals,{adjusted_out:100,transfer_out:300,transfer_in:500});
 assert.equal(r.rows.filter(x=>x.debit===25).length,1);
 assert.equal(r.rows.some(x=>x.account_code==="1250"),false);
});
test("no period activity gives zero estimate and no phantom cash",()=>{
 const r=buildProfitAndLoss({sales:{total_sales:0,total_discount:0,total_tax:0,at_sale_collected:0},expenses:{total_expenses:0},purchases:{total_purchases:0,amount_paid:0,payments_in_period:0},returns:{total_return_amount:0},debts:{debt_payments:0}});
 assert.equal(r.net_sales,0);assert.equal(r.conservative_cash_position,0);
});
