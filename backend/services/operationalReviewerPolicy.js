"use strict";
const MANAGER_KINDS=new Set(["return_refund","sale_edit","sale_void"]);
const AUDITOR_KINDS=new Set([...MANAGER_KINDS,"product_price_change"]);
function canReviewOperationalKind(role,kind){
 return role==="admin"||(role==="manager"&&MANAGER_KINDS.has(kind))||(role==="auditor"&&AUDITOR_KINDS.has(kind));
}
// Historical export name: the independent-review guard applies to both delegated reviewer roles.
function managerCanReviewRequest(role,reviewerId,request){
 if(!["manager","auditor"].includes(role))return true;
 return !!request&&canReviewOperationalKind(role,request.approval_kind)&&Number.isInteger(Number(request.requested_by))&&Number(request.requested_by)>0&&Number.isInteger(Number(reviewerId))&&Number(reviewerId)>0&&Number(request.requested_by)!==Number(reviewerId);
}
module.exports={MANAGER_KINDS,AUDITOR_KINDS,canReviewOperationalKind,managerCanReviewRequest};
