"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {requireOwnerDebtAdmin}=require("../middleware/ownerDebtAdminMiddleware");
function run(user){let status=200,passed=false,body;const res={status(n){status=n;return this;},json(v){body=v;return this;}};requireOwnerDebtAdmin({user},res,()=>{passed=true;});return {status,passed,body};}
test("owner portfolio permits authenticated administrators",()=>{assert.equal(run({role:"admin"}).passed,true);});
test("owner portfolio rejects all lower roles even with workspace admin override",()=>{for(const role of ["manager","auditor","staff","cashier","salesperson","sales_person",""]){const r=run({role,workspace_role:"admin",effective_permissions:["*"]});assert.equal(r.status,403,role);assert.equal(r.passed,false);}});
test("owner portfolio requires authentication",()=>assert.equal(run(null).status,401));
