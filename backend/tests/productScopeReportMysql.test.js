"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {loadProductScope}=require("../services/productScopeReportService");
test("real MySQL: mixed receipt excludes engine and motorbike lines after allocating discount and tax",{skip:process.env.PRODUCT_SCOPE_DISPOSABLE_MYSQL!=="true"},async()=>{
 const db=require("mysql2/promise").createPool({host:"127.0.0.1",port:3306,user:"owner_ci",password:"owner_ci_fixture",database:"owner_ci_fixture",timezone:"Z"});
 try{for(const sql of [
 "CREATE TABLE sales(id INT PRIMARY KEY,branch_id INT,created_at DATETIME,receipt_number VARCHAR(30),customer_name VARCHAR(100),payment_type VARCHAR(20),sale_status VARCHAR(20),is_voided INT,subtotal DECIMAL(12,2),discount_amount DECIMAL(12,2),tax_amount DECIMAL(12,2),total DECIMAL(12,2),amount_paid DECIMAL(12,2),balance DECIMAL(12,2))",
 "CREATE TABLE sale_items(id INT PRIMARY KEY,sale_id INT,product_id INT,product_name VARCHAR(100),quantity INT,unit_price DECIMAL(12,2),line_total DECIMAL(12,2),cost_price_at_sale DECIMAL(12,2))",
 "CREATE TABLE products(id INT PRIMARY KEY,branch_id INT,name VARCHAR(100),category VARCHAR(100),quantity INT,low_stock_threshold INT,cost_price DECIMAL(12,2),selling_price DECIMAL(12,2),is_active INT)",
 "CREATE TABLE returns(id INT PRIMARY KEY,branch_id INT,sale_id INT,product_id INT,quantity INT,return_type VARCHAR(20),refund_amount DECIMAL(12,2),refund_method VARCHAR(20),returned_at DATETIME,reason TEXT)",
 "CREATE TABLE debts(id INT PRIMARY KEY,branch_id INT,sale_id INT)",
 "CREATE TABLE debt_payments(id INT PRIMARY KEY,branch_id INT,debt_id INT,amount DECIMAL(12,2),payment_method VARCHAR(20),paid_at DATETIME)",
 "CREATE TABLE sale_payment_allocations(id INT PRIMARY KEY,branch_id INT,sale_id INT,payment_channel VARCHAR(20),amount DECIMAL(12,2))",
 "CREATE TABLE expenses(id INT PRIMARY KEY,branch_id INT,amount DECIMAL(12,2),expense_date DATE,is_voided INT,is_reversal INT)",
 "INSERT INTO debts VALUES(1,1,1)",
 "INSERT INTO debt_payments VALUES(1,1,1,495,'momo','2026-12-02')",
 "INSERT INTO sale_payment_allocations VALUES(1,1,1,'cash',990)",
 "INSERT INTO expenses VALUES(1,1,150,'2026-12-02',0,0),(2,1,999,'2026-12-02',1,0)",
 "INSERT INTO products VALUES(1,1,'Filter','Parts',2,5,50,100,1),(2,1,'Engine','Engine',1,5,500,1000,1),(3,1,'Motorbike','Motorbike',1,5,200,400,1)",
 "INSERT INTO sales VALUES(1,1,'2026-12-01 23:59:59','R1','Customer','cash','completed',0,1500,150,135,1485,1485,0),(2,2,'2026-12-01','R2','Other','cash','completed',0,100,0,0,100,100,0)",
 "INSERT INTO sale_items VALUES(1,1,1,'Filter',1,100,100,50),(2,1,2,'Engine',1,1000,1000,500),(3,1,3,'Motorbike',1,400,400,200),(4,2,1,'Filter',1,100,100,50)",
 "INSERT INTO returns VALUES(1,1,1,1,1,'refund',99,'cash','2026-12-02','test'),(2,1,1,2,1,'refund',990,'cash','2026-12-02','excluded')"
 ])await db.query(sql);
 const args={database:db,branchId:1,query:{from:"2026-12-01",to:"2026-12-02",exclude_engines_motorbikes:"1"}};
 const r=await loadProductScope(args);assert.equal(r.totals.gross,100);assert.equal(r.totals.discount,10);assert.equal(r.totals.pretax,90);assert.equal(r.totals.tax,9);assert.equal(r.totals.invoice,99);assert.equal(r.totals.historical_cost,50);assert.equal(r.totals.margin_before_returns,40);assert.equal(r.totals.refunds,99);assert.equal(r.totals.omitted_sale_lines,2);assert.equal(r.totals.low_stock_count,1);assert.equal(r.products[0].name,"Filter");assert.equal(r.daily.length,1);assert.equal(r.totals.initial_collections,66);assert.equal(r.totals.debt_collections,33);assert.equal(r.totals.total_collections,99);assert.equal(r.totals.estimated_expenses,10);assert.equal(r.totals.store_expenses,150);
 const later=await loadProductScope({...args,query:{...args.query,from:"2026-12-02"}});assert.equal(later.totals.initial_collections,0);assert.equal(later.totals.debt_collections,33);assert.equal(later.totals.pretax,0);
 await assert.rejects(()=>loadProductScope({...args,query:{from:"2026-12-01",to:"2026-11-30"}}),/valid date range/);
 }finally{await db.end();}
});
