"use strict";
// Managers may confirm their own refunds. Approval of other staff requests remains
// an administrator decision. Manager master-price edits use the separate audited route.
const MANAGER_KINDS=new Set(["return_refund"]);
const AUDIT_VISIBLE_KINDS=new Set(["return_refund","sale_edit","sale_void","product_price_change"]);
function canReviewOperationalKind(role,kind){
 return role==="admin"||(role==="manager"&&MANAGER_KINDS.has(kind));
}
function managerCanReviewRequest(role,reviewerId,request){
 if(role!=="manager")return role==="admin";
 return !!request&&MANAGER_KINDS.has(request.approval_kind)&&Number.isInteger(Number(request.requested_by))&&Number(request.requested_by)>0&&Number.isInteger(Number(reviewerId))&&Number(reviewerId)>0&&Number(request.requested_by)===Number(reviewerId);
}
module.exports={MANAGER_KINDS,AUDIT_VISIBLE_KINDS,canReviewOperationalKind,managerCanReviewRequest};
