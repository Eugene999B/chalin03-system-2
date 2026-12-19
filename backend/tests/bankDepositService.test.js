"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {validateDeposit,filters,report,createDeposit,changeStatus}=require("../services/bankDepositService");
const input={deposit_date:"2026-08-01",amount:"100.25",bank_name:" Test Bank ",bank_branch:"Dunkwa",account_name:"Business",account_last4:"0012",reference:"SLIP-01",method:"cash",funding_source:"sales_receipts",deposited_by:"Depositor",purpose:"Sales deposit",notes:""};
test("validates money, dates, masked account and normalized reference",()=>{
 const d=validateDeposit(input);assert.equal(d.amount,"100.25");assert.equal(d.bank_key,"test bank");assert.equal(d.reference_key,"slip-01");assert.equal(d.account_last4,"0012");
 for(const patch of [{amount:"0"},{amount:"-1"},{amount:"12.001"},{amount:"1e5"},{deposit_date:"2026-02-30"},{deposit_date:"2099-01-01"},{account_last4:"12345678"},{method:"invalid"},{reference:""}])assert.throws(()=>validateDeposit({...input,...patch}));
 assert.throws(()=>filters({from:"2026-12-01",to:"2026-11-30"}));assert.throws(()=>filters({status:"unknown"}));
});
test("bank deposit MySQL ledger: duplicate, exact amounts, filtering, rollback and branch isolation",{skip:process.env.BANK_DEPOSIT_DISPOSABLE_MYSQL!=="true"},async()=>{
 const mysql=require("mysql2/promise"),fs=require("node:fs"),path=require("node:path");
 const db=mysql.createPool({host:"127.0.0.1",port:3306,user:"deposit_ci",password:"deposit_ci_fixture",database:"deposit_ci_fixture",timezone:"Z"});
 const audit=async()=>{},manager={id:10,role:"manager",full_name:"Manager"},admin={id:20,role:"admin",full_name:"Admin"};
 try{
 await db.query("CREATE TABLE branches(id INT PRIMARY KEY) ENGINE=InnoDB");
 await db.query("INSERT INTO branches VALUES(1),(2)");
 await db.query("CREATE TABLE schema_migrations(migration_name VARCHAR(150) PRIMARY KEY,description TEXT,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
 const sql=fs.readFileSync(path.join(__dirname,"../migrations/20261212_bank_deposit_ledger.sql"),"utf8");
 await require("../scripts/sqlScriptRunner").executeSqlScript(db,sql,"bank deposit fixture migration");
 const a=await createDeposit(db,1,manager,input,audit);
 await assert.rejects(()=>createDeposit(db,1,manager,{...input,bank_name:"test bank",reference:"slip-01"},audit),{statusCode:409});
 await createDeposit(db,1,manager,{...input,reference:"SLIP-02",deposit_date:"2026-09-01",amount:"200.50",funding_source:"owner_funds"},audit);
 await createDeposit(db,2,manager,{...input,amount:"999"},audit);
 await assert.rejects(()=>createDeposit(db,1,manager,{...input,reference:"ROLLBACK"},async()=>{throw Error("audit failure");}),/audit failure/);
 await assert.rejects(()=>changeStatus(db,1,manager,a.id,"verify",{verification_reference:"B1"},audit),{statusCode:403});
 await assert.rejects(()=>changeStatus(db,2,admin,a.id,"verify",{verification_reference:"B1"},audit),{statusCode:404});
 await assert.rejects(()=>changeStatus(db,1,{...manager,role:"admin"},a.id,"verify",{verification_reference:"B1"},audit),{statusCode:409});
 await changeStatus(db,1,admin,a.id,"verify",{verification_reference:"B1"},audit);
 const all=await report(db,1,{});assert.equal(all.totals.total_amount,300.75);assert.equal(all.totals.verified_amount,100.25);assert.equal(all.totals.pending_amount,200.50);assert.equal(all.totals.total_count,2);assert.equal(all.by_bank.length,1);
 const month=await report(db,1,{from:"2026-08-01",to:"2026-08-31",bank:"TEST BANK"});assert.equal(month.totals.total_amount,100.25);assert.equal(month.rows[0].account_last4,"0012");
 await changeStatus(db,1,admin,a.id,"void",{reason:"Duplicate bank posting reversed"},audit);
 const after=await report(db,1,{},true);assert.equal(after.totals.total_amount,200.50);assert.equal(after.totals.voided_amount,100.25);assert.equal(after.totals.total_count,2);assert.equal(after.rows.find(r=>r.id===a.id).verification_reference,"B1");assert.equal(after.by_bank[0].amount,200.50);
 assert.equal((await report(db,2,{})).totals.total_amount,999);
 assert.equal((await report(db,1,{status:"voided"})).totals.total_amount,0);
 }finally{await db.end();}
});
