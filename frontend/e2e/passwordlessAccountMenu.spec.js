import {test,expect} from "@playwright/test";

const workspace={id:1,code:"spare_parts",name:"Spare Parts"};
const account={id:20,username:"account-menu-fixture",full_name:"Synthetic Manager",role:"manager",
 login_method:"passkey",workspace_role:"manager",access_role:"manager",workspace_code:"spare_parts",active_workspace:workspace,
 primary_workspace_code:"spare_parts",category_assignment_status:"assigned",branch_id:1,default_branch_id:1,
 branch_code:"TEST",branch_name:"Fixture Store",selected_branch:{id:1,code:"TEST",name:"Fixture Store"},
 effective_permissions:["workspace.view","page.spare_parts.stock_count.view"]};
const json=(route,data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});

async function fixture(page,{mustChange=false}={}){
 const user={...account,must_change_password:mustChange};
 await page.addInitScript(account=>{
  localStorage.setItem("chalin03_token","synthetic-account-menu");
  localStorage.setItem("chalin03_user",JSON.stringify(account));
  localStorage.removeItem("chalin03_app_installed");
 },user);
 await page.route("http://api.test/api/**",async route=>{
  const url=new URL(route.request().url()),path=url.pathname.replace(/^\/api/,"");
  if(path==="/auth/me")return json(route,{status:"success",user,workspace});
  if(path==="/workspace-context/options")return json(route,{status:"success",managed_workspace:false,automatic_access:true,contexts:[]});
  if(path==="/spare-parts/stock-counts")return json(route,{status:"success",sessions:[]});
  if(path==="/auth/passwordless/mode")return json(route,{pilot:true});
  if(path==="/auth/passwordless/account/status")return json(route,{authenticator_active:true,google_linked:false});
  if(path.startsWith("/auth/passwordless/passkeys"))return json(route,{credentials:[]});
  return json(route,{status:"success",summary:{},data:[],rows:[],notifications:[]});
 });
}
async function openAccount(page,mobile=true){
 if(mobile)await page.getByRole("button",{name:"☰ Menu",exact:true}).click();
 await page.getByRole("button",{name:"Account options for Synthetic Manager"}).click();
 const panel=page.getByRole("region",{name:"Account actions"});
 await expect(panel).toBeVisible();
 return panel;
}

for(const viewport of [{width:390,height:844},{width:320,height:568},{width:1366,height:768}]){
 test(`passwordless account actions fit sidebar at ${viewport.width} × ${viewport.height}`,async({page},info)=>{
  await page.setViewportSize(viewport);
  await fixture(page);
  await page.goto("/stock-count");
  await expect(page.getByRole("heading",{name:"My blind stock count"})).toBeVisible();
  const panel=await openAccount(page,viewport.width<921);
  const accountTrigger=page.getByRole("button",{name:"Account options for Synthetic Manager"});
  await expect(accountTrigger).toHaveAttribute("aria-expanded","true");
  await expect(panel.getByRole("link",{name:/Account security/})).toBeVisible();
  await expect(panel.getByRole("link",{name:/Passkeys & devices/})).toBeVisible();
  await expect(panel.getByRole("button",{name:/Install app/})).toBeVisible();
  await expect(panel.getByRole("button",{name:/Logout/})).toBeVisible();
  await expect(panel.getByText("Working Store",{exact:true})).toHaveCount(0);
  await expect(page.getByText("Change Password",{exact:true})).toHaveCount(0);
  const [menuBox,profileBox,sidebarBox,navBox]=await Promise.all([panel.boundingBox(),accountTrigger.boundingBox(),page.locator(".premium-sidebar").boundingBox(),page.locator(".premium-nav-scroll").boundingBox()]);
  expect(menuBox.x).toBeGreaterThanOrEqual(sidebarBox.x);
  expect(menuBox.x+menuBox.width).toBeLessThanOrEqual(Math.min(sidebarBox.x+sidebarBox.width,viewport.width)+1);
  expect(menuBox.y).toBeGreaterThanOrEqual(navBox.y+navBox.height-1);
  expect(menuBox.y+menuBox.height).toBeLessThanOrEqual(profileBox.y+1);
  expect(profileBox.y+profileBox.height).toBeLessThanOrEqual(viewport.height+1);
  // Supply a fake browser installation prompt, never interact with a real OS
  // installer or depend on the test machine's PWA availability.
  await page.evaluate(()=>{
   const event=new Event("beforeinstallprompt",{cancelable:true});
   Object.defineProperties(event,{prompt:{value:()=>Promise.resolve()},userChoice:{value:Promise.resolve({outcome:"dismissed"})}});
   window.dispatchEvent(event);
  });
  await panel.getByRole("button",{name:/Install app/}).click();
  await expect(panel.getByRole("status")).toContainText("Installation was cancelled.");
  await page.screenshot({path:info.outputPath(`account-menu-${viewport.width}.png`),fullPage:false});
  await page.keyboard.press("Escape");
  await expect(panel).not.toBeVisible();
  await expect(accountTrigger).toHaveAttribute("aria-expanded","false");
  await expect(accountTrigger).toBeFocused();
  await accountTrigger.click();
  await panel.getByRole("link",{name:/Passkeys & devices/}).click();
  await expect(page).toHaveURL(/\/account-security#passkeys$/);
  await expect(page.getByRole("heading",{name:"Account security",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Passkeys & devices",exact:true})).toBeVisible();
  const securityHeading=page.getByRole("heading",{name:"Account security",exact:true});
  expect(await securityHeading.evaluate(el=>getComputedStyle(el,"::after").content)).toBe("none");
  const divider=page.locator(".gate4-account-security .gate4__divider span");
  await expect(divider).toHaveText("My sign-in methods");
  expect(await divider.evaluate(el=>getComputedStyle(el,"::after").content)).toBe("none");
  await page.getByRole("link",{name:"Back to my workspace"}).click();
  await expect(page).toHaveURL(/\/stock-count$/);
 });
}
test("old password bookmarks and the legacy security flag route to passwordless account security",async({page})=>{
 await fixture(page);
 await page.goto("/change-password");
 await expect(page).toHaveURL(/\/account-security$/);
 await expect(page.getByRole("heading",{name:"Account security",exact:true})).toBeVisible();
 await expect(page.locator("input[type=password]")).toHaveCount(0);
});
test("legacy security requirement cannot bypass account security or redirect in a loop",async({page})=>{
 await fixture(page,{mustChange:true});
 await page.goto("/stock-count");
 await expect(page).toHaveURL(/\/account-security$/);
 await expect(page.getByRole("heading",{name:"Account security",exact:true})).toBeVisible();
});

test("logout keeps the existing session termination behavior",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await fixture(page);
 await page.goto("/stock-count");
 const panel=await openAccount(page);
 const request=page.waitForRequest(req=>req.url().endsWith("/auth/logout")&&req.method()==="POST");
 await panel.getByRole("button",{name:/Logout/}).click();
 await request;
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem("chalin03_token"))).toBeNull();
});
