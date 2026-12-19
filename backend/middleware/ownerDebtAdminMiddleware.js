"use strict";
// This private owner portfolio uses the authenticated account's base role,
// not workspace-role overrides or general auditor operation exceptions.
function requireOwnerDebtAdmin(req,res,next){
 if(!req.user)return res.status(401).json({status:"error",message:"Authentication required."});
 if(String(req.user.role||"").trim().toLowerCase()!=="admin")return res.status(403).json({status:"error",code:"OWNER_DEBT_ADMIN_ONLY",message:"Owner debt is restricted to administrators."});
 return next();
}
module.exports={requireOwnerDebtAdmin};
