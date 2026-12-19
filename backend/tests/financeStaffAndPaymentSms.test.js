const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const access=require("../security/equipmentDivisionAccess"),templates=require("../security/equipmentBusinessRoleTemplates"),staff=require("../services/financeStaffInvitationService");
const admin={id:123,role:"manager",workspace_role:"finance_admin",primary_workspace_code:"equipment_hire",workspace_code:"equipment_hire"};
test("installment administrator can access Finance, never Hire or dual division",()=>{
 assert.equal(access.hasEquipmentDivisionAccess(admin,"finance"),true);
 assert.equal(access.hasEquipmentDivisionAccess(admin,"hire"),false);
 assert.equal(access.hasEquipmentDivisionAccess(admin,"both"),false);
 assert.equal(access.isEquipmentAdministrator(admin),false);
 assert.equal(templates.roleTemplate("finance_admin").global_role,"manager");
 assert.equal(staff.isFinanceAdmin(admin),true);
 assert.equal(staff.isFinanceAdmin({...admin,workspace_code:"spare_parts"}),false);
 assert.equal(staff.permittedRole(admin,"finance_admin"),false);
 assert.equal(staff.permittedRole(admin,"manager"),false);
 assert.equal(staff.permittedRole(admin,"credit_officer"),true);
});
test("Finance onboarding links preserve division without store branch",()=>{
 const link=require("../services/staffAccountInvitation").invitationUrl("token",null,"equipment_hire");
 assert.equal(new URLSearchParams(new URL(link).hash.slice(1)).get("workspace"),"equipment_hire");
 assert.equal(new URLSearchParams(new URL(link).hash.slice(1)).get("branch"),"");
});
test("new opening and Ready Cash payments trigger post-commit boss alert",()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,"..",f),"utf8");
 const deposit=read("routes/equipmentFinanceDepositReservationRoutes.js");
 assert.match(deposit,/result\.payment\?\.id && !result\.already_recorded/);
 assert.match(deposit,/sendBossPaymentAlert\(\{paymentId:result\.payment\.id/);
 const cash=read("routes/equipmentFinanceReadyCashRoutes.js");
 assert.match(cash,/paymentId: paymentInsert\.insertId/);
 assert.match(cash,/sendBossPaymentAlert\(\{paymentId:saved\.paymentId/);
 const svc=read("services/equipmentFinanceProfessionalService.js");
 assert.match(svc,/GET_LOCK\(\?, 0\)/);
 assert.match(svc,/alert\.id IS NULL/);
 assert.match(svc,/p\.created_at>=CAST\(g\.value_text AS DATETIME\)/);
});
