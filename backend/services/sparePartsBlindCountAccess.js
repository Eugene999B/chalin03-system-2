"use strict";

const {isOriginalSystemAdministrator}=require("../security/systemAdminIdentity");
const {validateUserCategoryAccess}=require("./categoryIsolationService");
const {resolveEffectivePermissions}=require("./permissionOverrideService");
const {hasPermission}=require("../security/permissionCatalog");

const COUNT_PERMISSION="page.spare_parts.stock_count.view";
const COUNT_ROLES=["admin","manager","auditor"];
const ownsCount=(count,userId)=>Number.isSafeInteger(Number(userId))&&Number(userId)>0&&Number(count?.created_by)===Number(userId);
const isSubmitted=count=>["submitted","reviewed"].includes(count?.status);

// Reuse the account's existing workspace, page and store access rules. Sharing
// never grants a new role, a new store, or a new page permission.
async function eligibleCountViewers(connection,branchId,ownerId,viewerId=null){
 const [users]=await connection.query([
   "SELECT u.id,u.username,u.full_name,u.role,u.default_branch_id,u.can_access_all_branches,",
   "EXISTS (SELECT 1 FROM user_branch_access ba WHERE ba.user_id=u.id AND ba.branch_id=? AND ba.can_access=TRUE) AS has_explicit_access",
   "FROM users u WHERE u.id<>? AND u.is_active=TRUE AND COALESCE(u.is_login_locked,0)=0",
   "AND u.role IN ('admin','manager','auditor')",
   viewerId===null?"":"AND u.id=?",
   "ORDER BY u.full_name,u.id"
 ].filter(Boolean).join(" "),viewerId===null?[branchId,ownerId]:[branchId,ownerId,viewerId]);
 const eligible=[];
 for(const user of users){
   if(!COUNT_ROLES.includes(String(user.role).toLowerCase()))continue;
   if(!isOriginalSystemAdministrator(user)&&Number(user.can_access_all_branches)!==1&&Number(user.default_branch_id)!==Number(branchId)&&Number(user.has_explicit_access)!==1)continue;
   const category=await validateUserCategoryAccess({user,workspaceCode:"spare_parts",connection});
   if(!category.ok)continue;
   const effective_permissions=await resolveEffectivePermissions({...user,workspace_code:"spare_parts",workspace_role:category.workspaceRole},{connection});
   if(!hasPermission({...user,effective_permissions},COUNT_PERMISSION))continue;
   eligible.push({user_id:Number(user.id),name:user.full_name||user.username,role:user.role});
 }
 return eligible;
}
async function hasCountAccess(connection,count,userId,{ownerOnly=false,lock=false}={}){
 if(!count)return false;
 if(ownsCount(count,userId))return true;
 if(ownerOnly||!isSubmitted(count))return false;
 const [rows]=await connection.query(
   "SELECT id FROM spare_parts_blind_count_shares WHERE count_id=? AND viewer_id=? AND revoked_at IS NULL LIMIT 1"+(lock?" FOR UPDATE":""),
   [count.id,userId]);
 return rows.length>0;
}

module.exports={COUNT_PERMISSION,COUNT_ROLES,ownsCount,isSubmitted,eligibleCountViewers,hasCountAccess};
