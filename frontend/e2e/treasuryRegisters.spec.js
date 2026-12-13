import {test,expect} from "@playwright/test";
const workspace={id:1,code:"spare_parts",name:"Spare Parts"};
const account={id:101,provider:"Test Bank",account_name:"Fixture company",account_last4:"0012"};
function json(route,data,status=200){return route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});}
async function prepare(page,role){
 const user={id:12,username:"treasury-fixture",full_name:"Synthetic Treasury User",role,workspace_role:role,access_role:role,workspace_code:"spare_parts",active_workspace:workspace,primary_workspace_code:"spare_parts",category_assignment_status:"assigned",branch_id:1,default_branch_id:1,branch_code:"MAIN",branch_name:"Fixture Store",selected_branch:{id:1,code:"MAIN",name:"Fixture Store"},effective_permissions:["workspace.view","page.spare_parts.bank_deposits.view","page.spare_parts.momo_accounts.view"]};
 const requests=[];
 await page.addInitScript(u=>{localStorage.setItem("chalin03_token","synthetic-treasury-only");localStorage.setItem("chalin03_user",JSON.stringify(u));},user);
 await page.route("http://api.test/api/**",route=>{
 const p=new URL(route.request().url()).pathname.replace(/^\/api/,"");
 if(p==="/auth/me")return json(route,{status:"success",user,workspace});
 if(p==="/workspace-context/options")return json(route,{status:"success",managed_workspace:false,automatic_access:true,contexts:[]});
 if(p.startsWith("/treasury/")){requests.push(p);if(p.endsWith("/accounts"))return json(route,{accounts:[account]});if(p.endsWith("/legacy-accounts"))return json(route,{accounts:[]});if(p.endsWith("/transactions")&&route.request().method()==="POST")return json(route,{id:42,status:"recorded"},201);if(p.endsWith("/report")&&role==="auditor")return json(route,{account,period:{from:"2026-08-01",to:"2026-08-31"},opening:"100.00",inflow:"200.00",outflow:"50.00",charges:"1.00",closing:"249.00",pending:1,verified:0,voided:0,rows:[{id:3,source:"movement",transaction_date:"2026-08-05",transaction_time:"12:00:00",reference:"TEST-1",transaction_type:"deposit",counterparty:"Test",narration:"Fixture deposit",credit:"200.00",debit:"0.00",fee:"1.00",balance:"249.00",status:"recorded",recorded_by:9,recorded_by_name:"Recorder"}],breakdown:{type:[{label:"deposit",count:1,inflow:"200.00",outflow:"0.00",charges:"1.00",net:"199.00"}]},reconciliations:[]});return json(route,{message:"Fixture denied"},403);}
 return json(route,{status:"success",data:[],rows:[],summary:{},notifications:[]});
 });
 return requests;
}
test("mobile manager records a bank withdrawal without ever fetching statement data",async({page},info)=>{
 await page.setViewportSize({width:390,height:844});const requests=await prepare(page,"manager");await page.goto("/bank-deposits");
 await expect(page.getByRole("heading",{name:"Bank Accounts",exact:true})).toBeVisible();
 const box=await page.locator(".tr-header").boundingBox();expect(box.height).toBeLessThan(190);
 await expect(page.getByRole("button",{name:"Statement",exact:true})).toHaveCount(0);
 await expect(page.getByRole("button",{name:"Analysis",exact:true})).toHaveCount(0);
 await page.getByLabel("Account",{exact:true}).selectOption("101");
 await page.getByLabel("Transaction type").selectOption("withdrawal");
 await page.getByLabel("Amount (GHS)",{exact:true}).fill("50.00");
 await page.getByLabel("Transaction ID / slip reference").fill("TEST-WITHDRAWAL");
 await page.getByLabel("Sender, recipient or source").fill("Fixture recipient");
 await expect(page.getByLabel("Provider balance before (if shown, GHS)")).toHaveCount(0);
 await expect(page.getByLabel("Purpose / narration")).toHaveCount(0);
 await expect(page.getByLabel("Sender name",{exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Record transaction",exact:true}).last().click();
 await expect(page.getByText("Transaction #42 saved.",{exact:false})).toBeVisible();
 expect(requests.some(x=>/\/report|\/export|\/legacy-accounts|\/reconciliations/.test(x))).toBe(false);
 await page.screenshot({path:info.outputPath("mobile-recording.png"),fullPage:true});
});
test("auditor sees MoMo statement, analysis and reconciliation",async({page},info)=>{
 await page.setViewportSize({width:1440,height:900});await prepare(page,"auditor");await page.goto("/momo-accounts");
 await expect(page.getByRole("heading",{name:"MoMo Accounts",exact:true})).toBeVisible();
 await page.getByLabel("Account",{exact:true}).selectOption("101");await page.getByLabel("From",{exact:true}).fill("2026-08-01");await page.getByLabel("To",{exact:true}).fill("2026-08-31");await page.getByRole("button",{name:"Apply period"}).click();
 await expect(page.getByRole("heading",{name:"CHALIN03 MoMo Statement"})).toBeVisible();await expect(page.getByRole("button",{name:"PDF",exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:"Void",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Analysis",exact:true}).click();await expect(page.getByRole("heading",{name:"Detailed account analysis"})).toBeVisible();
 await page.getByRole("button",{name:"Reconcile",exact:true}).click();await expect(page.getByRole("heading",{name:"Compare to the original statement"})).toBeVisible();
 await page.screenshot({path:info.outputPath("auditor-reconciliation.png"),fullPage:true});
});
