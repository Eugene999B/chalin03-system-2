"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const s=require("../services/treasuryRegisterService");
const staff={id:10,role:"staff",full_name:"Recorder"},manager={id:11,role:"manager",full_name:"Manager"},admin={id:20,role:"admin",full_name:"Admin"},auditor={id:21,role:"auditor",full_name:"Auditor"};
const base={account_id:1,transaction_date:"2026-08-05",transaction_time:"13:30",transaction_type:"transfer_received",amount:"120.25",charges:"1.25",reference:" TX-001 ",counterparty:"Customer",narration:"Transfer"};
test("recording roles cannot read statements or analysis",async()=>{
 for(const role of ["staff","manager","cashier"]){const u={role};assert.equal(s.canRecord(u),true);assert.equal(s.canReview(u),false);await assert.rejects(()=>s.report(null,1,"bank",u,{}),{statusCode:403});await assert.rejects(()=>s.reconcile(null,1,"momo",u,{},()=>{}),{statusCode:403});await assert.rejects(()=>s.createAccount(null,1,"bank",u,{},()=>{}),{statusCode:403});}
 for(const u of [admin,auditor])assert.equal(s.canReview(u),true);
 assert.equal(s.canRecord({role:"unknown"}),false);
 const source=fs.readFileSync(path.join(__dirname,"../routes/treasuryRegisterRoutes.js"),"utf8");
 for(const route of ["/report","/export","/reconciliations","/legacy-accounts"])assert.ok(source.includes(JSON.stringify(route)+",reviewer"),route);
 const old=fs.readFileSync(path.join(__dirname,"../routes/bankDepositRoutes.js"),"utf8");
 assert.match(old,/router\.use\(requireRole\("admin","auditor"\)/);
});
test("direction is derived server-side, input is validated and fee is not double-counted",()=>{
 const m=s.validateMovement("momo",{...base,direction:"out"});assert.equal(m.direction,"in");assert.equal(m.reference_key,"tx-001");
 const minimal=s.validateMovement("momo",{account_id:1,transaction_date:"2026-08-05",transaction_type:"transfer_received",amount:"10.00"});
 assert.match(minimal.reference,/^CH03-/);assert.equal(minimal.counterparty,"Not specified");assert.equal(minimal.narration,"");assert.equal(minimal.charges,"0.00");
 assert.throws(()=>s.validateMovement("momo",{...base,levy:"1.20"}),/E-Levy is not supported/);
 assert.equal(s.validateMovement("momo",{...base,levy:"0"}).charges,"1.25");
 for(const p of [{amount:"0"},{amount:"-3"},{amount:"0.001"},{transaction_date:"2026-02-30"},{transaction_date:"2099-01-01"},{transaction_time:"25:00"},{transaction_type:"withdrawal"},{transaction_type:"fee",charges:"2"}])assert.throws(()=>s.validateMovement("momo",{...base,...p}));
 assert.equal(s.validateMovement("bank",{...base,transaction_type:"withdrawal"}).direction,"out");
 assert.equal(s.validateAccount("bank",{provider:"Test Bank",account_name:"Company",account_last4:"0012",opening_date:"2026-08-01",opening_balance:"-1.25",opening_reference:"Original statement"}).opening_balance,"-1.25");
});
test("exact opening, running and closing balances with transfers, fees and voids",()=>{
 const rows=[
 {direction:"in",transaction_type:"deposit",amount:"100.25",charges:"0",status:"verified"},
 {direction:"out",transaction_type:"withdrawal",amount:"50.10",charges:"0.20",status:"recorded"},
 {direction:"out",transaction_type:"fee",amount:"1.05",charges:"0",status:"recorded"},
 {direction:"in",transaction_type:"deposit",amount:"999.99",charges:"0",status:"voided"}
 ].map(r=>({...r,transaction_date:"2026-08-05",recorded_by_name:"Recorder",counterparty:"Customer"}));
 const report=s.calculate(10000n,rows);assert.equal(report.opening,"100.00");assert.equal(report.inflow,"100.25");assert.equal(report.outflow,"50.10");assert.equal(report.charges,"1.25");assert.equal(report.closing,"148.90");assert.equal(report.pending,2);assert.equal(report.voided,1);assert.equal(report.rows[0].balance,"200.25");assert.equal(report.rows[3].balance,"148.90");
});
test("disposable MySQL: legacy continuity, account isolation, reconciliation and rollback",{skip:process.env.TREASURY_DISPOSABLE_MYSQL!=="true"},async()=>{
 const mysql=require("mysql2/promise"),db=mysql.createPool({host:"127.0.0.1",port:3306,user:"treasury_ci",password:"treasury_ci_fixture",database:"treasury_ci_fixture",timezone:"Z"}),audit=async()=>{};
 const accountInput={provider:"Test Bank",account_name:"Company",account_last4:"0012",opening_date:"2026-08-01",opening_balance:"100.00",opening_reference:"Original statement"};
 try{
 await db.query("CREATE TABLE branches(id INT PRIMARY KEY) ENGINE=InnoDB");
 await db.query("INSERT INTO branches VALUES(1),(2)");
 await db.query("CREATE TABLE schema_migrations(migration_name VARCHAR(150) PRIMARY KEY,description TEXT,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)");
 for(const name of ["20261212_bank_deposit_ledger","20261213_treasury_registers"])await require("../scripts/sqlScriptRunner").executeSqlScript(db,fs.readFileSync(path.join(__dirname,"../migrations/"+name+".sql"),"utf8"),name);
 await require("../services/bankDepositService").createDeposit(db,1,manager,{deposit_date:"2026-08-02",bank_name:"Test Bank",bank_branch:"Dunkwa",account_name:"Company",account_last4:"0012",reference:"OLD-1",amount:"200.15",method:"cash",funding_source:"sales_receipts",deposited_by:"Manager",purpose:"Deposit"},audit);
 await assert.rejects(()=>s.createAccount(db,1,"bank",admin,{...accountInput,opening_date:"2026-08-03"},audit),{statusCode:400});
 const bank=await s.createAccount(db,1,"bank",admin,accountInput,audit),momo=await s.createAccount(db,1,"momo",admin,{...accountInput,provider:"MTN MoMo"},audit);
 const list=await s.listAccounts(db,1,"bank",staff);assert.equal(list.length,1);assert.equal("opening_balance" in list[0],false);
 const tx={...base,account_id:bank.id,transaction_type:"withdrawal",amount:"50.10",charges:"0.25"};
 const m=await s.record(db,1,"bank",staff,tx,audit);
 await assert.rejects(()=>s.record(db,1,"bank",staff,tx,audit),{statusCode:409});
 await assert.rejects(()=>s.record(db,1,"bank",staff,{...tx,reference:"OLD-1"},audit),{statusCode:409});
 await assert.rejects(()=>s.record(db,2,"bank",staff,{...tx,reference:"CROSS"},audit),{statusCode:404});
 await assert.rejects(()=>s.record(db,1,"bank",staff,{...tx,account_id:momo.id,reference:"WRONG-KIND"},audit),{statusCode:404});
 await assert.rejects(()=>s.record(db,1,"bank",staff,{...tx,reference:"ROLLBACK"},async()=>{throw Error("audit failure");}),/audit failure/);
 await assert.rejects(()=>s.review(db,1,"bank",manager,bank.id,m.id,"verify",{verification_reference:"Original"},audit),{statusCode:403});
 await assert.rejects(()=>s.review(db,1,"bank",{...staff,role:"auditor"},bank.id,m.id,"verify",{verification_reference:"Original"},audit),{statusCode:409});
 await s.review(db,1,"bank",auditor,bank.id,m.id,"verify",{verification_reference:"Original"},audit);
 const q={account_id:bank.id,from:"2026-08-03",to:"2026-08-31"},report=await s.report(db,1,"bank",auditor,q);
 assert.equal(report.opening,"300.15");assert.equal(report.closing,"249.80");assert.equal(report.rows.length,1);assert.equal(report.verified,1);
 const all=await s.report(db,1,"bank",admin,{...q,from:"2026-08-01"});assert.equal(all.rows[0].source,"legacy");assert.equal(all.inflow,"200.15");
 const recon=await s.reconcile(db,1,"bank",auditor,{...q,external_opening:"300.15",external_closing:"250.00",statement_reference:"Aug statement"},audit);assert.equal(recon.closing_variance,"0.20");
 await assert.rejects(()=>s.review(db,1,"bank",auditor,bank.id,m.id,"void",{reason:"Correction"},audit),{statusCode:403});
 await s.review(db,1,"bank",admin,bank.id,m.id,"void",{reason:"Correction"},audit);
 assert.equal((await s.report(db,1,"bank",admin,q)).closing,"300.15");
 await s.record(db,1,"momo",manager,{...base,account_id:momo.id},audit);
 assert.equal((await s.report(db,1,"momo",admin,{...q,account_id:momo.id})).closing,"219.00");
 }finally{await db.end();}
});
