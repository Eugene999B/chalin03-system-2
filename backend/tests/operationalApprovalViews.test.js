"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { approvalViewDefinition, approvalViewMetadata } = require("../services/operationalApprovalViews");
const { listOperationalRequests } = require("../services/operationalApprovalService");
const { pool } = require("../config/db");

test("view definition uses the Ghana business date and never submission time", () => {
  const definition = approvalViewDefinition("today", new Date("2026-12-17T23:59:59Z"));
  assert.deepEqual(definition.selection.params, ["2026-12-17"]);
  assert.match(definition.selection.sql, /\$\.closing_date/);
  assert.doesNotMatch(definition.selection.sql, /created_at/);
  assert.deepEqual(approvalViewDefinition("today", new Date("2026-12-18T00:00:00Z")).selection.params, ["2026-12-18"]);
  assert.equal(definition.countParams.length, 2);
  assert.throws(() => approvalViewDefinition("today' OR 1=1"), /valid Approval Centre section/);
  const meta = approvalViewMetadata("today", definition, {view_today: 54, summary_total: 100}, 9);
  assert.equal(meta.page.page, 3);
  assert.equal(meta.page.total, 54);
  assert.equal(meta.summary.total, 100);
});

test("section counts and result rows share the authenticated branch and staff visibility restrictions", async t => {
  const calls = [];
  t.mock.method(pool, "query", async (sql, params) => {
    calls.push({sql,params});
    if (/information_schema.COLUMNS/.test(sql)) return [[{ready:6}]];
    if (/COUNT\(\*\) AS summary_total/.test(sql)) return [[{summary_total: 51, view_today: 51}]];
    return [[{id:3, approval_kind:"daily_closing", execution_status:"pending",
      requested_by:44, approval_payload_json:JSON.stringify({closing_date:new Date().toISOString().slice(0,10),expected:{total:200}})}]];
  });
  const data = await listOperationalRequests({user:{id:44,role:"staff",branch_id:2}},{view:"today",page:2});
  const today = data.page.business_date;
  assert.deepEqual(calls[1].params,[today,today,2,44]);
  assert.deepEqual(calls[2].params,[2,44,today,25,25]);
  for(const query of calls.slice(1)) {
    assert.match(query.sql, /aur.branch_id = \?/);
    assert.match(query.sql, /aur.requested_by = \?/);
  }
  assert.equal(data.summary.total, 51);
  assert.equal(data.requests[0].approval_payload.expected,undefined);
  assert.equal(data.requests[0].approval_payload_json,undefined);
});

test("disposable MySQL: sections include today's posted counts, independent history pages, expiry and other approvals without crossing stores",
  {skip:process.env.CHALIN03_CREDIT_DISPOSABLE_MYSQL !== "true",timeout:30000}, async t => {
  const mysql = require("mysql2/promise");
  // Fixed isolated CI database, never application environment credentials.
  const conn = await mysql.createConnection({host:"127.0.0.1",port:3306,user:"credit_ci",password:"credit_ci_fixture",database:"credit_ci_fixture"});
  try {
    await conn.query("CREATE TEMPORARY TABLE audit_unlock_requests (id INT PRIMARY KEY, branch_id INT, approval_kind VARCHAR(50), requested_by INT, reviewed_by INT, status VARCHAR(20), execution_status VARCHAR(20), expires_at DATETIME NULL, created_at DATETIME, requested_action VARCHAR(255), reason VARCHAR(255), approval_amount DECIMAL(12,2), approval_payload_json JSON)");
    await conn.query("CREATE TEMPORARY TABLE branches (id INT PRIMARY KEY, code VARCHAR(20), name VARCHAR(50), location VARCHAR(50))");
    // MySQL temporary tables cannot be joined twice under different aliases.
    await conn.query("CREATE TEMPORARY TABLE fixture_requesters (id INT PRIMARY KEY, full_name VARCHAR(50), username VARCHAR(50), role VARCHAR(20))");
    await conn.query("CREATE TEMPORARY TABLE fixture_reviewers LIKE fixture_requesters");
    await conn.query("INSERT INTO branches VALUES (1,'A','Store A','Ghana'),(2,'B','Store B','Ghana')");
    await conn.query("INSERT INTO fixture_requesters VALUES (10,'Staff A','staffa','staff'),(11,'Staff B','staffb','staff'),(12,'Auditor','audit','auditor')");
    await conn.query("INSERT INTO fixture_reviewers VALUES (20,'Manager','manager','manager')");
    const today = new Date().toISOString().slice(0,10), older = new Date(Date.now()-86400000).toISOString().slice(0,10);
    async function add(id, date, state, {branch=1,requester=10,kind="daily_closing",expired=false}={}) {
      await conn.query(
        "INSERT INTO audit_unlock_requests VALUES (?,?,?,?,20,?,?,IF(?,DATE_SUB(NOW(),INTERVAL 1 DAY),DATE_ADD(NOW(),INTERVAL 1 DAY)),NOW(),?,?,100,?)",
        [id,branch,kind,requester,state==="rejected"?"rejected":state==="executed"?"approved":"pending",state,expired,
          "Request "+id,"Synthetic count",JSON.stringify({closing_date:date,expected:{total:100}})]
      );
    }
    for(let id=1;id<=30;id++) await add(id,older,"pending");
    await add(31,today,"executed");
    await add(32,today,"pending");
    await add(33,today,"failed");
    await add(34,older,"executed");
    await add(35,older,"pending",{expired:true});
    await add(36,older,"rejected");
    await add(37,older,"pending",{kind:"return_refund"});
    await add(38,today,"pending",{branch:2,requester:11});
    await add(39,today,"pending",{requester:12});
    t.mock.method(pool,"query",async(sql,params)=>{
      if(/information_schema.COLUMNS/.test(sql))return [[{ready:6}]];
      return conn.query(sql.replace("JOIN users requester","JOIN fixture_requesters requester")
        .replace("JOIN users reviewer","JOIN fixture_reviewers reviewer"),params);
    });
    const manager={user:{id:20,branch_id:1,role:"manager"}};
    const load=(view,page=1)=>listOperationalRequests(manager,{view,page});
    const todays=await load("today");
    assert.deepEqual(todays.requests.map(x=>x.id),[33,32,31]);
    assert.deepEqual(todays.views,{today:3,backlog:30,approved:2,issues:3,other:1,other_attention:1});
    assert.equal(todays.summary.total,37);
    assert.equal(todays.summary.expired,1);
    const backlog=await load("backlog");
    assert.equal(backlog.requests.length,25);
    assert.equal(backlog.page.total_pages,2);
    assert.deepEqual((await load("backlog",2)).requests.map(x=>x.id),[5,4,3,2,1]);
    assert.deepEqual((await load("approved")).requests.map(x=>x.id),[31,34]);
    const issues=await load("issues");
    assert.deepEqual(issues.requests.map(x=>x.id),[33,36,35]);
    assert.equal(issues.requests.find(x=>x.id===35).execution_status,"expired");
    assert.deepEqual((await load("other")).requests.map(x=>x.id),[37]);
    const staff=await listOperationalRequests({user:{id:11,branch_id:2,role:"staff"}},{view:"today"});
    assert.deepEqual(staff.requests.map(x=>x.id),[38]);
    assert.equal(staff.requests[0].approval_payload.expected,undefined);
  } finally {
    await conn.end();
  }
});
