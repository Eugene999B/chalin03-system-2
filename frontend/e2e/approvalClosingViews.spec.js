import { test, expect } from "@playwright/test";

const workspace = {id:1, code:"spare_parts", name:"Spare Parts"};
const user = {id:20, username:"closing-fixture", full_name:"Synthetic Manager", role:"manager",
  workspace_role:"manager", access_role:"manager", workspace_code:"spare_parts", active_workspace:workspace,
  primary_workspace_code:"spare_parts", category_assignment_status:"assigned", branch_id:1, default_branch_id:1,
  branch_code:"AJAKAA", branch_name:"Fixture Store", selected_branch:{id:1,code:"AJAKAA",name:"Fixture Store"},
  effective_permissions:["workspace.view","page.spare_parts.bank_deposits.view"]};
const today = new Date().toISOString().slice(0,10);
const earlier = new Date(Date.now()-86400000*9).toISOString().slice(0,10);
const record = (id,date,state,kind="daily_closing") => ({
  id, approval_kind:kind, request_code:"APR-TEST-"+id, branch_code:"AJAKAA", branch_name:"Fixture Store",
  created_at:today+"T16:50:31Z", requested_by:10, requested_by_role:"staff", requested_by_name:"Fixture Staff",
  approval_amount:23185, execution_status:state, reason:"Fixture count",
  approval_payload:{closing_date:date,cash_counted:23185,momo_counted:0,bank_counted:0,other_counted:0,
    expected:{cash:23185,momo:0,bank:0,other:0,total:23185},return_type:"stock_only",quantity:1,refund_amount:0},
});
const sections = {
  today:[record(31,today,"pending"),record(32,today,"executed")],
  backlog:Array.from({length:30},(_,i)=>record(30-i,earlier,"pending")),
  approved:[record(32,today,"executed"),record(33,earlier,"executed")],
  issues:[record(34,earlier,"failed"),record(35,earlier,"rejected")],
  other:[record(36,today,"pending","return_refund"),
    {...record(37,today,"pending","sale_edit"),reason:"Corrected wrong item"},
    {...record(38,today,"pending","sale_edit"),requested_by:20,requested_by_role:"manager",requested_by_name:"Synthetic Manager",reason:"Own correction"},
    {...record(39,today,"pending","sale_void"),reason:"Void remains administrator-controlled"}],
};
const counts = Object.fromEntries(Object.entries(sections).map(([key,rows])=>[key,rows.length]));
counts.other_attention=4;
const summary={total:36,pending:32,failed:1,executed:2,rejected:1};
const json=(route,data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});

test("mobile Approval Centre keeps today's posted closing visible and preserves previous dates and other requests", async ({page},info)=>{
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(account=>{
    localStorage.setItem("chalin03_token","synthetic-closing-only");
    localStorage.setItem("chalin03_user",JSON.stringify(account));
  },user);
  await page.route("http://api.test/api/**",route=>{
    const url=new URL(route.request().url());
    const path=url.pathname.replace(/^\/api/,"");
    if(path==="/auth/me")return json(route,{status:"success",user,workspace});
    if(path==="/workspace-context/options")return json(route,{status:"success",managed_workspace:false,automatic_access:true,contexts:[]});
    if(path==="/audit-unlock-requests/operational"){
      const view=url.searchParams.get("view"), n=Number(url.searchParams.get("page")||1);
      const rows=sections[view]||Object.values(sections).flat();
      return json(route,{status:"success",summary,requests:rows.slice((n-1)*25,n*25),request_views:counts,
        request_view:{key:view,page:n,page_size:25,total:rows.length,total_pages:Math.max(1,Math.ceil(rows.length/25)),business_date:today},review_auth_method:"authenticator"});
    }
    if(path==="/audit-unlock-requests/operational/37/approve" && route.request().method()==="POST"){
      const body=route.request().postDataJSON();
      expect(body.authenticator_code).toBe("123456");
      expect(body.password).toBeUndefined();
      sections.other.find(item=>item.id===37).execution_status="executed";
      return json(route,{status:"success",message:"Synthetic manager edit approved"});
    }
    if(path.startsWith("/treasury/")) return json(route,{accounts:[],legacy_accounts:[]});
    if(route.request().method()!=="GET")return json(route,{status:"error",message:"Synthetic read-only test"},405);
    return json(route,{status:"success",summary:{},data:[],rows:[],notifications:[]});
  });
  await page.goto("/bank-deposits");
  await expect(page.getByRole("heading",{name:"Bank Accounts",exact:true})).toBeVisible();
  await page.locator(".approval-launcher-button").click();
  const cards=page.locator(".approval-card");
  await expect(cards).toHaveCount(2);
  await expect(page.getByText("Approved & posted",{exact:true})).toBeVisible();
  await expect(page.getByText("APR-TEST-1",{exact:false})).toHaveCount(0);
  const modal=page.locator(".approval-modal");
  const box=await modal.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(391);
  await page.screenshot({path:info.outputPath("today-approval-mobile.png"),fullPage:true});
  await page.getByRole("button",{name:/Earlier closings waiting/}).click();
  await expect(cards).toHaveCount(25);
  await page.getByRole("button",{name:"Next",exact:true}).click();
  await expect(cards).toHaveCount(5);
  await expect(page.locator(".approval-pagination")).toContainText("Page 2 of 2");
  await page.getByRole("button",{name:/Approved closings/}).click();
  await expect(cards).toHaveCount(2);
  await expect(page.getByText("Approved & posted",{exact:true})).toHaveCount(2);
  await page.getByRole("button",{name:/Failed \/ rejected closings/}).click();
  await expect(page.getByText("Execution Failed",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/Other approvals/}).click();
  await expect(page.getByText("Customer Return · APR-TEST-36")).toBeVisible();
  await expect(cards).toHaveCount(4);
  const staffEdit=cards.filter({hasText:"APR-TEST-37"});
  const ownEdit=cards.filter({hasText:"APR-TEST-38"});
  const saleVoid=cards.filter({hasText:"APR-TEST-39"});
  await expect(staffEdit.getByRole("button",{name:"Approve and Execute",exact:true})).toBeVisible();
  await expect(ownEdit.getByRole("button",{name:"Approve and Execute",exact:true})).toBeVisible();
  await expect(saleVoid.getByRole("button",{name:"Approve and Execute",exact:true})).toHaveCount(0);
  await staffEdit.getByRole("button",{name:"Approve and Execute",exact:true}).click();
  const review=page.locator(".approval-review-modal");
  await expect(review).toContainText("Completed Sale Edit");
  await review.locator("input[autocomplete='one-time-code']").fill("123456");
  page.once("dialog",dialog=>dialog.accept());
  await review.getByRole("button",{name:"Approve and Execute Now",exact:true}).click();
  await expect(staffEdit).toContainText("Executed");
  await page.getByRole("button",{name:/Today's closings/}).click();
  await expect(cards).toHaveCount(2);
  await page.getByRole("button",{name:"Approve and Execute",exact:true}).click();
  await expect(page.locator(".approval-review-modal")).toContainText("Business date");
  await page.screenshot({path:info.outputPath("review-date-mobile.png"),fullPage:true});
});
