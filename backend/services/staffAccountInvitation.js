"use strict";
const {digestChallenge,safeEqualHex}=require("./staffPasswordlessCrypto");
const INVITATION_TTL_SECONDS=24*60*60;
function payloadOf(token){
 const m=/^([1-9]\d{0,14})\.([1-9]\d{0,12})\.([a-f0-9]{64})$/.exec(String(token||""));
 if(!m)return null;
 const id=Number(m[1]),expires=Number(m[2]);
 return Number.isSafeInteger(id)&&Number.isSafeInteger(expires)?{id,expires,signature:m[3]}:null;
}
function signature(id,expires,phone,version,env){
 return digestChallenge("staff-invitation:v1:"+id+":"+expires+":"+String(phone||"")+":"+Number(version||0),env);
}
function issueStaffInvitation({id,phone,version,now=Date.now(),env=process.env}){
 if(!Number.isSafeInteger(Number(id))||Number(id)<=0||!phone)throw Error("Invalid invitation identity");
 const expires=Math.floor(now/1000)+INVITATION_TTL_SECONDS;
 return id+"."+expires+"."+signature(id,expires,phone,version,env);
}
function verifyStaffInvitation(token,{id,phone,version,now=Date.now(),env=process.env}){
 const p=payloadOf(token);
 if(!p||p.id!==Number(id)||!phone||p.expires<=Math.floor(now/1000)||
    p.expires>Math.floor(now/1000)+INVITATION_TTL_SECONDS)return false;
 return safeEqualHex(p.signature,signature(p.id,p.expires,phone,version,env));
}
function invitationUrl(token,branchId,workspace="spare_parts"){
 return "https://work.chalin03.com/login#invite="+encodeURIComponent(token)+"&branch="+encodeURIComponent(String(branchId||""))+(workspace==="spare_parts"?"":"&workspace="+encodeURIComponent(workspace));
}
module.exports={INVITATION_TTL_SECONDS,payloadOf,issueStaffInvitation,verifyStaffInvitation,invitationUrl};
