"use strict";
// A manager can still clear a refund prepared before the direct-entry release.
const STORE_KINDS = new Set(["stock_movement", "expense_create", "purchase_create", "daily_closing"]);
const MANAGER_KINDS = new Set(["return_refund", "product_price_change", "sale_edit", ...STORE_KINDS]);
const LOWER_ROLES=new Set(["cashier","staff"]);
const AUDIT_VISIBLE_KINDS=new Set([...MANAGER_KINDS, "sale_void"]);
function canReviewOperationalKind(role,kind){return role==="admin"||(role==="manager"&&MANAGER_KINDS.has(kind));}
function managerCanReviewRequest(role,reviewerId,request){
 if(role!=="manager")return role==="admin";
 if(!request||!MANAGER_KINDS.has(request.approval_kind)||!Number.isInteger(Number(request.requested_by))||Number(request.requested_by)<=0||!Number.isInteger(Number(reviewerId))||Number(reviewerId)<=0)return false;
 if(Number(request.requested_by)===Number(reviewerId))return ["return_refund","sale_edit"].includes(request.approval_kind);
 return LOWER_ROLES.has(String(request.requested_by_role||"").toLowerCase());
}
module.exports={STORE_KINDS,MANAGER_KINDS,LOWER_ROLES,AUDIT_VISIBLE_KINDS,canReviewOperationalKind,managerCanReviewRequest};
