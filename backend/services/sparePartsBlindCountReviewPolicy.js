"use strict";

const validActor=id=>Number.isSafeInteger(Number(id))&&Number(id)>0;
function isSelfReview(session,id){
  return validActor(id)&&(Number(session.created_by)===Number(id)||Number(session.submitted_by)===Number(id));
}
function canReviewBlindCount(session,role,id){
  if(session?.status!=="submitted"||!validActor(id))return false;
  const normalized=String(role||"").toLowerCase();
  return normalized==="manager"||(normalized==="admin"&&!isSelfReview(session,id));
}
function storedReviewMode(session){
  if(session.status!=="reviewed")return null;
  if(!validActor(session.reviewed_by))return "unknown";
  if(isSelfReview(session,session.reviewed_by))return "self";
  return validActor(session.created_by)&&validActor(session.submitted_by)?"independent":"unknown";
}
function reviewStatus(session){
  if(session.status!=="reviewed")return "Submitted - awaiting management review";
  const mode=storedReviewMode(session);
  return mode==="self"?"Manager self-approved (not independent)":mode==="independent"?"Independently reviewed":"Reviewed - reviewer relationship not recorded";
}
module.exports={isSelfReview,canReviewBlindCount,storedReviewMode,reviewStatus};
