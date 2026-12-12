"use strict";
const MANAGER_KINDS=new Set(["return_refund","sale_edit","sale_void"]);
function canReviewOperationalKind(role,kind){
 return role==="admin"||(role==="manager"&&MANAGER_KINDS.has(kind))||(role==="auditor"&&kind==="product_price_change");
}
function managerCanReviewRequest(role,reviewerId,request){
 if(role!=="manager")return true;
 return !!request&&MANAGER_KINDS.has(request.approval_kind)&&Number.isInteger(Number(request.requested_by))&&Number(request.requested_by)>0&&Number(reviewerId)>0&&Number(request.requested_by)!==Number(reviewerId);
}
module.exports={MANAGER_KINDS,canReviewOperationalKind,managerCanReviewRequest};
