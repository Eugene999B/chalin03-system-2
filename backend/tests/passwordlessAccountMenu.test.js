"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const read=name=>fs.readFileSync(path.resolve(__dirname,"../../frontend",name),"utf8");
test("Account menus expose passwordless security and do not route to the retired form",()=>{
 for(const file of ["components/SidebarAccountMenu.jsx","components/Layout.jsx","layouts/MiningLayout.jsx","layouts/EquipmentHireLayout.jsx","layouts/InstallmentFinanceLayout.jsx"]){
  const source=read("src/"+file);
  assert.doesNotMatch(source,/Change Password|onChangePassword|goToChangePassword|path:\s*"[^"]*change-password"/,file);
 }
 const menu=read("src/components/SidebarAccountMenu.jsx");
 assert.match(menu,/to="\/account-security"/);
 assert.match(menu,/to="\/account-security#passkeys"/);
 assert.match(menu,/InstallAppButton/);
 assert.match(menu,/onLogout\(\)/);
 assert.doesNotMatch(menu,/Working Store/);
 assert.match(menu,/aria-controls/);
 const routes=read("src/App.jsx");
 assert.doesNotMatch(routes,/import ChangePasswordPage|<ChangePasswordPage/);
 assert.equal([...routes.matchAll(/path="change-password"\s+element=\{<Navigate to="\/account-security" replace \/>\}/g)].length,4);
 const guard=read("src/components/ProtectedRoute.jsx");
 assert.match(guard,/mustChangePassword && location\.pathname !== "\/account-security"/);
 assert.match(guard,/<Navigate to="\/account-security" replace \/>/);
 assert.doesNotMatch(guard,/to=\{changePasswordPath\}/);
});
test("Account actions are an in-flow, keyboard accessible disclosure instead of an absolute overlay",()=>{
 const css=read("src/styles/sidebarPolish.css");
 assert.match(css,/grid-template-areas: "profile"/);
 assert.match(css,/grid-template-areas: "actions" "profile"/);
 assert.match(css,/\.compact-account-menu\[hidden\]\s*\{display:none\}/);
 const block=css.match(/\.compact-account-menu \{([\s\S]*?)\n\}/)[1];
 assert.doesNotMatch(block,/position:\s*absolute/);
 assert.match(block,/overflow-y: auto/);
 assert.match(block,/max-height: min\(44dvh/);
});
