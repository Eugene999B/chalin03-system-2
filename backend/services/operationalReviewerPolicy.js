"use strict";
// Managers review price/refund requests from lower-level staff and confirm their own refunds.
const MANAGER_KINDS=new Set(["return_refund","product_price_change"]);
const LOWER_ROLES=new Set(["cashier","staff"]);
const AUDIT_VISIBLE_KINDS=new Set(["return_refund","sale_edit","sale_void","product_price_change"]);
function canReviewOperationalKind(role,kind){return role==="admin"||(role==="manager"&&MANAGER_KINDS.has(kind));}
function managerCanReviewRequest(role,reviewerId,request){
 if(role!=="manager")return role==="admin";
 if(!request||!MANAGER_KINDS.has(request.approval_kind)||!Number.isInteger(Number(request.requested_by))||Number(request.requested_by)<=0||!Number.isInteger(Number(reviewerId))||Number(reviewerId)<=0)return false;
 if(Number(request.requested_by)===Number(reviewerId))return request.approval_kind==="return_refund";
 return LOWER_ROLES.has(String(request.requested_by_role||"").toLowerCase());
}
module.exports={MANAGER_KINDS,LOWER_ROLES,AUDIT_VISIBLE_KINDS,canReviewOperationalKind,managerCanReviewRequest};
