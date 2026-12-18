import { test, expect } from "@playwright/test";

const workspace={id:1,code:"spare_parts",name:"Spare Parts"};
const user={id:20,username:"count-fixture",full_name:"Synthetic Manager",role:"manager",
 workspace_role:"manager",access_role:"manager",workspace_code:"spare_parts",active_workspace:workspace,
 primary_workspace_code:"spare_parts",category_assignment_status:"assigned",branch_id:1,default_branch_id:1,
 branch_code:"TEST",branch_name:"Fixture Store",selected_branch:{id:1,code:"TEST",name:"Fixture Store"},
 effective_permissions:["workspace.view","page.spare_parts.stock_count.view"]};
const at="2026-12-18T10:00:00Z";
const entry=(id,title,is_owner,status,created_by_name)=>({id,title,is_owner,status,created_by_name,total_items:1,completed_items:status==="draft"?0:1,created_at:at});
const draft=entry(1,"My private draft",1,"draft",user.full_name);
const submitted=entry(2,"My submitted count",1,"submitted",user.full_name);
const shared=entry(3,"Report from another manager",0,"submitted","Other Manager");
const response=(route,data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});

test("personal count workspace separates ownership and shared reports; only owners manage access",async({page},info)=>{
 await page.setViewportSize({width:390,height:844});
 await page.addInitScript(account=>{
   localStorage.setItem("chalin03_token","synthetic-private-count");
   localStorage.setItem("chalin03_user",JSON.stringify(account));
 },user);
 let granted=false,sharedRevoked=false;
 const person={user_id:25,name:"Fixture Auditor",role:"auditor"};
 await page.route("http://api.test/api/**",async route=>{
  const path=new URL(route.request().url()).pathname.replace(/^\/api/,"");
  const method=route.request().method();
  if(path==="/auth/me")return response(route,{status:"success",user,workspace});
  if(path==="/workspace-context/options")return response(route,{status:"success",managed_workspace:false,automatic_access:true,contexts:[]});
  if(path==="/spare-parts/stock-counts")return response(route,{status:"success",sessions:[draft,submitted,...(sharedRevoked?[]:[shared])]});
  if(path==="/spare-parts/stock-counts/2/access")return response(route,{status:"success",
   shared_with:granted?[{...person,granted_at:at,currently_eligible:true}]:[],eligible_users:granted?[]:[person]});
  if(path==="/spare-parts/stock-counts/2/access/25"&&method==="PUT"){
   granted=true;return response(route,{status:"success",message:"Shared with Fixture Auditor."});
  }
  if(path==="/spare-parts/stock-counts/2/access/25"&&method==="DELETE"){
   granted=false;return response(route,{status:"success",message:"Access revoked. New views and downloads are blocked."});
  }
  if(path==="/spare-parts/stock-counts/3/visibility")return sharedRevoked?response(route,{message:"Count not found."},404):response(route,{accessible:true});
  const exact=path.match(/^\/spare-parts\/stock-counts\/(\d+)$/);
  if(exact){
   const record=[draft,submitted,shared].find(row=>row.id===Number(exact[1]));
   if(!record||record===shared&&sharedRevoked)return response(route,{message:"Count not found."},404);
   return response(route,{status:"success",session:{...record,is_owner:Boolean(record.is_owner),
    can_edit:record===draft,can_manage_sharing:record===submitted,can_review:record!==draft,
    review_mode:record===submitted?"self":"independent",submitted_at:record===draft?null:at,
    submitted_by_name:record.created_by_name},items:[{product_id:1,name:"Test part",category:"Test",counted_qty:record===draft?null:2}]});
  }
  return response(route,{status:"success",summary:{},data:[],rows:[],notifications:[]});
 });
 await page.goto("/stock-count");
 await expect(page.getByRole("heading",{name:"My blind stock count"})).toBeVisible();
 await expect(page.getByRole("button",{name:/My private draft/})).toBeVisible();
 await expect(page.getByRole("button",{name:/Report from another manager/})).toHaveCount(0);
 await page.getByRole("button",{name:/My private draft/}).click();
 await expect(page.getByRole("heading",{name:"Private to you"})).toBeVisible();
 await expect(page.getByRole("spinbutton",{name:"Physical quantity of Test part"})).toBeEnabled();
 await expect(page.getByRole("button",{name:"Manage access"})).toHaveCount(0);
 await page.getByRole("button",{name:/My submitted count/}).click();
 await expect(page.getByRole("button",{name:"Approve my stock count"})).toBeDisabled(); // approval notes required
 await page.getByRole("button",{name:"Manage access"}).click();
 await expect(page.getByText("Only you",{exact:true})).toBeVisible();
 await page.getByLabel("Find an authorized user").fill("Auditor");
 await page.getByLabel("Choose a person").selectOption("25");
 await page.getByRole("button",{name:"Grant access"}).click();
 await expect(page.getByText("Owner + 1 shared")).toBeVisible();
 await expect(page.locator(".blind-share-person").filter({hasText:"Fixture Auditor"})).toBeVisible();
 await page.screenshot({path:info.outputPath("private-count-sharing-mobile.png"),fullPage:true});
 const panel=await page.locator(".blind-privacy").boundingBox();
 expect(panel.x).toBeGreaterThanOrEqual(0);
 expect(panel.x+panel.width).toBeLessThanOrEqual(391);
 page.once("dialog",dialog=>dialog.accept());
 await page.getByRole("button",{name:"Remove",exact:true}).click();
 await expect(page.getByText("Only you",{exact:true})).toBeVisible();
 await page.getByRole("button",{name:/Shared with me/}).click();
 await page.getByRole("button",{name:/Report from another manager/}).click();
 await expect(page.getByRole("heading",{name:"Shared access",exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Manage access"})).toHaveCount(0);
 await expect(page.getByRole("button",{name:/Finish Count/})).toHaveCount(0);
 await expect(page.getByRole("button",{name:/PDF Executive report/})).toBeVisible();
 sharedRevoked=true;
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await expect(page.getByText("You no longer have access to this stock count.")).toBeVisible();
 await expect(page.getByRole("heading",{name:"Your own counting workspace"})).toBeVisible();
});
