"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {buildOwnerDebtReport}=require("../services/ownerDebtReportService");
test("owner debt executes the real report SQL against disposable MySQL", {skip:process.env.OWNER_DEBT_DISPOSABLE_MYSQL!=="true"},async()=>{
 const mysql=require("mysql2/promise");
 const db=mysql.createPool({host:"127.0.0.1",port:3306,user:"owner_ci",password:"owner_ci_fixture",database:"owner_ci_fixture",timezone:"Z"});
 try{
 for(const sql of [
 "CREATE TABLE sales(id INT PRIMARY KEY,branch_id INT,customer_id INT,receipt_number VARCHAR(30))",
 "CREATE TABLE debts(id INT PRIMARY KEY,branch_id INT,sale_id INT,customer_id INT,amount_owed DECIMAL(12,2),amount_paid DECIMAL(12,2),balance DECIMAL(12,2),status VARCHAR(20),due_date DATE,created_at DATETIME)",
 "CREATE TABLE users(id INT PRIMARY KEY,full_name VARCHAR(100),username VARCHAR(50))",
 "CREATE TABLE debt_payments(id INT PRIMARY KEY,branch_id INT,debt_id INT,amount DECIMAL(12,2),payment_method VARCHAR(20),received_by INT,paid_at DATETIME,notes TEXT)",
 "INSERT INTO sales VALUES(1,1,101,'R1'),(2,1,102,'R2'),(3,2,101,'OTHER')",
 "INSERT INTO debts VALUES(1,1,1,101,100,40,60,'partial','2026-01-01','2026-07-01 00:00:00'),(2,1,2,102,80,20,60,'partial',NULL,'2026-06-30 23:59:59'),(3,2,3,101,900,0,900,'unpaid',NULL,'2026-07-01 00:00:00')",
 "INSERT INTO users VALUES(1,'Recorded Staff','staff')",
 "INSERT INTO debt_payments VALUES(1,1,1,40,'cash',1,'2026-07-02 23:59:59','Payment'),(2,1,2,20,'bank',NULL,'2026-07-03 00:00:00',NULL)"
 ])await db.query(sql);
 const selected=[{id:101,name:"Site A"},{id:102,name:"Site B"}],args={branchId:1,database:db,loadSites:async()=>selected};
 const result=await buildOwnerDebtReport({...args,query:{from:"2026-07-01",to:"2026-07-02"}});
 assert.equal(result.totals.current_balance,120);assert.equal(result.totals.all_time_owed,180);assert.equal(result.totals.period_debt,100);assert.equal(result.totals.period_payments,40);assert.equal(result.payments[0].received_by,"Recorded Staff");assert.equal(result.open_debts.length,2);
 const full=await buildOwnerDebtReport({...args,query:{site:"102"}});
 assert.equal(full.totals.current_balance,60);assert.equal(full.totals.period_payments,20);assert.equal(full.payments[0].received_by,"Not recorded");
 const empty=await buildOwnerDebtReport({...args,query:{},loadSites:async()=>[]});assert.equal(empty.totals.current_balance,0);
 await assert.rejects(()=>buildOwnerDebtReport({...args,query:{from:"2026-02-30"}}),/Invalid date range/);
 }finally{await db.end();}
});
