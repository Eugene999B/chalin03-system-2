import { expect, test } from "@playwright/test";

const workspace = { id: 2, code: "equipment_hire", name: "Equipment Business" };
const manager = {
  id: 84,
  username: "signature-ui-manager",
  full_name: "Signature UI Finance Manager",
  role: "manager",
  workspace_role: "finance_manager",
  access_role: "finance_manager",
  workspace_code: "equipment_hire",
  active_workspace: workspace,
  effective_permissions: ["fleet.assets.view", "fleet.assets.manage"],
};

const customers = [
  {
    id: 301,
    customer_code: "EFC-0301",
    customer_name: "Adwoa Signature Construction",
    customer_type: "company",
    phone: "0240000301",
    whatsapp_phone: "0240000301",
    email: "accounts@example.test",
    address: "Accra",
    contact_person: "Adwoa Mensah",
    risk_notes: "",
    is_active: 1,
    finance_application_count: 2,
    finance_agreement_count: 1,
    outstanding_balance: 365000,
  },
  {
    id: 302,
    customer_code: "EFC-0302",
    customer_name: "Kojo Earthworks Limited",
    customer_type: "company",
    phone: "0240000302",
    whatsapp_phone: "",
    email: "",
    address: "Kumasi",
    contact_person: "Kojo Asare",
    risk_notes: "",
    is_active: 1,
    finance_application_count: 1,
    finance_agreement_count: 1,
    outstanding_balance: 210000,
  },
];

function json(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function prepareFinance(page, onSave) {
  await page.addInitScript((user) => {
    localStorage.setItem("chalin03_token", "signature-ui-manager-token");
    localStorage.setItem("chalin03_user", JSON.stringify(user));
  }, manager);

  await page.route("http://api.test/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api/, "");
    if (path === "/auth/me") {
      return json(route, { status: "success", user: manager, workspace });
    }
    if (path === "/equipment-catalogue/sales/phase-one/customers") {
      return json(route, { status: "success", customers });
    }
    if (path === "/equipment-catalogue/sales/private-documents/customers/301/portrait") {
      return route.fulfill({ status: 204 });
    }
    if (path === "/equipment-catalogue/sales/phase-one/customers/301" && request.method() === "PUT") {
      onSave?.(request.postDataJSON());
      return json(route, { status: "success", message: "Finance customer updated." });
    }
    if (path === "/workspace-context/options") {
      return json(route, {
        status: "success",
        managed_workspace: false,
        automatic_access: true,
        contexts: [],
      });
    }
    return json(route, { status: "error", message: `Unhandled ${request.method()} ${path}` }, 404);
  });
}

async function expectNoDocumentOverflow(page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }))
    )
    .toMatchObject({ width: expect.any(Number), scrollWidth: expect.any(Number) });

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectTouchHeight(locator, minimum = 44) {
  const box = await locator.boundingBox();
  expect(box, "Expected the control to have a layout box").not.toBeNull();
  expect(box.height).toBeGreaterThanOrEqual(minimum);
}

test("Installment Finance signature UI renders as an isolated desktop cockpit", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await prepareFinance(page);
  await page.goto("/equipment-installment-finance/applications?stage=customers");

  await expect(page.locator(".bwl-shell.bwl-theme-finance-signature")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Finance Customer Centre" })).toBeVisible();
  await expect(page.locator(".finance-simplified")).toBeVisible();
  await expect(page.locator(".bwl-sidebar")).toBeVisible();
  await expect(page.locator(".finance-simple__metric")).toHaveCount(4);
  await expect(page.getByText("Adwoa Signature Construction")).toBeVisible();
  await expect(page.getByText("Kojo Earthworks Limited")).toBeVisible();

  const heroBackground = await page.locator(".finance-simple__hero").evaluate(
    (node) => getComputedStyle(node).backgroundImage
  );
  expect(heroBackground).toContain("linear-gradient");

  const sidebarBackground = await page.locator(".bwl-sidebar").evaluate(
    (node) => getComputedStyle(node).backgroundImage
  );
  expect(sidebarBackground).toContain("linear-gradient");

  const customerGridColumns = await page.locator(".finance-simple__customer-grid").evaluate(
    (node) => getComputedStyle(node).gridTemplateColumns
  );
  expect(customerGridColumns.trim().split(/\s+/)).toHaveLength(1);

  const firstSummaryBox = await page.locator(".finance-simplified__customer-summary").first().boundingBox();
  expect(firstSummaryBox).not.toBeNull();
  expect(firstSummaryBox.width).toBeGreaterThan(300);

  const firstCustomerHeading = await page.locator(".finance-simplified__customer-summary h3").first().boundingBox();
  expect(firstCustomerHeading).not.toBeNull();
  expect(firstCustomerHeading.width).toBeGreaterThan(250);
  expect(firstCustomerHeading.height).toBeLessThan(60);

  await expectNoDocumentOverflow(page);
  await page.screenshot({ path: testInfo.outputPath("installment-signature-desktop.png"), fullPage: true });
});

test("Installment Finance signature UI is purpose-built for a phone viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareFinance(page);
  await page.goto("/equipment-installment-finance/applications?stage=customers");

  const mobileToggle = page.getByRole("button", { name: "Open workspace menu" });
  await expect(mobileToggle).toBeVisible();
  await expect(page.getByRole("heading", { name: "Finance Customer Centre" })).toBeVisible();
  await expect(page.locator(".finance-simple__metric")).toHaveCount(4);

  await expectTouchHeight(mobileToggle);
  await expectTouchHeight(page.getByLabel("Search Finance customer register"));
  await expectTouchHeight(page.getByRole("button", { name: "View Details" }).first());

  const metrics = page.locator(".finance-simple__metrics");
  const metricOverflow = await metrics.evaluate((node) => ({
    clientWidth: node.clientWidth,
    scrollWidth: node.scrollWidth,
    snap: getComputedStyle(node).scrollSnapType,
  }));
  expect(metricOverflow.scrollWidth).toBeGreaterThan(metricOverflow.clientWidth);
  expect(metricOverflow.snap).toContain("x");

  await expectNoDocumentOverflow(page);

  await mobileToggle.click();
  const openSidebar = page.locator(".bwl-sidebar.is-open");
  await expect(openSidebar).toBeVisible();
  await expect.poll(async () => (await openSidebar.boundingBox())?.x ?? -999).toBeGreaterThanOrEqual(-1);
  const sidebarBox = await openSidebar.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(sidebarBox.width).toBeLessThanOrEqual(390 * 0.91);
  await expect(page.getByRole("link", { name: /Customers/ })).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath("installment-signature-mobile-menu.png"), fullPage: true });

  await page.locator(".bwl-overlay").click({ position: { x: 380, y: 820 } });
  await expect(page.locator(".bwl-sidebar")).not.toHaveClass(/is-open/);
  await expect.poll(async () => (await page.locator(".bwl-sidebar").boundingBox())?.x ?? 0).toBeLessThan(-100);
  await page.screenshot({ path: testInfo.outputPath("installment-signature-mobile.png"), fullPage: true });
});


test("mobile customer details and edit use one scroll surface and save GPS without a missing photo API", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  let saved;
  const missingPhotoRequests = [];
  page.on("request", request => { if (/\/phase-one\/customers\/\d+\/photo$/.test(new URL(request.url()).pathname)) missingPhotoRequests.push(request.url()); });
  await prepareFinance(page, payload => { saved = payload; });
  await page.goto("/equipment-installment-finance/applications?stage=customers");
  await page.getByRole("button", {name:"View Details"}).first().click();
  const detail = page.getByRole("dialog", {name:"Finance customer details"});
  await expect(detail).toBeVisible();
  await expect.poll(() => detail.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
  await detail.getByText("Address", {exact:true}).scrollIntoViewIfNeeded();
  await expect.poll(() => detail.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await detail.getByRole("button", {name:"Edit Customer"}).click();
  const edit=page.getByRole("dialog", {name:"Edit Finance customer"});
  await expect(edit).toBeVisible();
  await edit.getByLabel("GhanaPost GPS address").fill("GA-123-4567");
  await edit.getByLabel("Internal risk / service note").scrollIntoViewIfNeeded();
  await expect.poll(() => edit.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await edit.getByRole("button", {name:"Save Customer"}).click();
  await expect(page.getByText("Finance customer updated.")).toBeVisible();
  expect(saved?.gps_address).toBe("GA-123-4567");
  expect(missingPhotoRequests).toEqual([]);
  await expectNoDocumentOverflow(page);
});


test("mobile agreement confirmation and manual rows fit the dialog",async ({page})=>{
 await page.setViewportSize({width:375,height:667});
 await prepareFinance(page);
 await page.route("**/api/equipment-catalogue/sales/agreement-activations/**",async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith("/readiness"))return json(route,{status:"success",readiness:{ready:true}});
  if(path.endsWith("/candidates"))return json(route,{status:"success",candidates:[{id:30,application_number:"ECAPP-TEST",customer_name:"Test customer",asset_code:"EX-001",asset_name:"Excavator",activation_ready:true,activation_blockers:[],activation_advisories:[],payment_frequency:"manual",financed_amount:1500000,quoted_total:1500000,approved_deposit:0,installment_count:2,proposed_first_due_date:"2027-01-01",final_due_date:"2027-02-01",approved_schedule:[{sequence_number:1,due_date:"2027-01-01",scheduled_amount:700000},{sequence_number:2,due_date:"2027-02-01",scheduled_amount:800000}]}]});
  return json(route,{status:"error"},404);
 });
 await page.goto("/equipment-installment-finance/applications?stage=activation");
 await page.getByRole("button",{name:"Review & Create"}).click();
 const dialog=page.getByRole("dialog",{name:"Activate Finance agreement"});
 const checkbox=dialog.getByRole("checkbox",{name:/Approved terms confirmed/});
 await checkbox.scrollIntoViewIfNeeded();
 const box=await checkbox.boundingBox();
 expect(box.width).toBeLessThanOrEqual(26);
 const textBox=await dialog.locator(".finance-simple__check>span").boundingBox();
 expect(textBox.width).toBeGreaterThan(150);
 expect(textBox.height).toBeLessThan(180);
 await checkbox.check();
 await expect(dialog.getByRole("button",{name:"Create Agreement"})).toBeEnabled();
 const row=dialog.locator(".finance-simple__schedule-list>article").first();
 expect(await row.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
 await expectNoDocumentOverflow(page);
});
