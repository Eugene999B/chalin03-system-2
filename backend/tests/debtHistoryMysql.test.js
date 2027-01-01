"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {loadDebtHistory}=require("../services/debtHistoryService");
test("history searches settled receipts and dated payment records without branch leaks",{skip:process.env.DEBT_HISTORY_DISPOSABLE_MYSQL!=="true"},async()=>{
 const mysql=require("mysql2/promise"),db=mysql.createPool({host:"127.0.0.1",port:3306,user:"owner_ci",password:"owner_ci_fixture",database:"owner_ci_fixture",timezone:"Z"});
 try{for(const sql of ["CREATE TABLE customers(id INT PRIMARY KEY,branch_id INT,name VARCHAR(100),phone VARCHAR(30),location VARCHAR(100))","CREATE TABLE sales(id INT PRIMARY KEY,branch_id INT,customer_id INT,customer_name VARCHAR(100),customer_phone VARCHAR(30),receipt_number VARCHAR(30))","CREATE TABLE debts(id INT PRIMARY KEY,branch_id INT,sale_id INT,customer_id INT,customer_name VARCHAR(100),customer_phone VARCHAR(30),amount_owed DECIMAL(12,2),amount_paid DECIMAL(12,2),balance DECIMAL(12,2),status VARCHAR(20),due_date DATE,created_at DATETIME)","CREATE TABLE users(id INT PRIMARY KEY,full_name VARCHAR(100),username VARCHAR(50))","CREATE TABLE debt_payments(id INT PRIMARY KEY,branch_id INT,debt_id INT,amount DECIMAL(12,2),payment_method VARCHAR(20),received_by INT,paid_at DATETIME,notes TEXT)","INSERT INTO customers VALUES(1,1,'Elder Site','123','Main'),(2,2,'Elder Site','123','Other')","INSERT INTO sales VALUES(1,1,1,'Elder Site','123','R1'),(2,2,2,'Elder Site','123','R2')","INSERT INTO debts VALUES(1,1,1,1,'Elder Site','123',100,100,0,'paid',NULL,'2026-07-01'),(2,2,2,2,'Elder Site','123',900,900,0,'paid',NULL,'2026-07-01')","INSERT INTO users VALUES(1,'Recorder','rec')","INSERT INTO debt_payments VALUES(1,1,1,100,'cash',1,'2026-07-02 23:59:59','test'),(2,2,2,900,'cash',1,'2026-07-02','other')"])await db.query(sql);
 const {loadDebtDeskAccounts}=require("../services/debtDeskAccountSummaryService");
 const all=await loadDebtDeskAccounts(db,1,{includePaid:true});assert.equal(all.accounts.length,1);assert.equal(all.accounts[0].total_owed,100);assert.equal(all.accounts[0].total_paid,100);assert.equal(all.accounts[0].master_customer_name,"Elder Site");
 const open=await loadDebtDeskAccounts(db,1);assert.equal(open.accounts.length,0);
 const receipts=await loadDebtHistory(db,1,{q:"Elder",status:"paid"});assert.equal(Number(receipts.summary.total_count),1);assert.equal(Number(receipts.summary.total_owed),100);
 const payments=await loadDebtHistory(db,1,{mode:"payments",q:"Recorder",from:"2026-07-02",to:"2026-07-02"});assert.equal(Number(payments.summary.period_payments),100);assert.equal(payments.rows[0].recorder,"Recorder");
 // A large settled account must not be limited to the former first 500 receipts.
 for(let id=10;id<515;id++)await db.query("INSERT INTO debts VALUES(?,1,1,1,'Elder Site','123',1,1,0,'paid',NULL,'2026-07-01')",[id]);
 const big=await loadDebtDeskAccounts(db,1,{includePaid:true});assert.equal(big.accounts[0].debt_count,506);assert.equal(big.accounts[0].total_paid,605);
 const none=await loadDebtHistory(db,1,{mode:"payments",from:"2026-07-03"});assert.equal(none.rows.length,0);
 }finally{await db.end();}
});
