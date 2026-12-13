"use strict";
// Separate submissions: the private link stays in the first SMS only.
const SETUP_GUIDE="CHALIN03 Setup: 1. Install Google Authenticator from Play Store/App Store. 2. Open SMS 1 link. Tap Send verification code, enter SMS code. 3. Copy Manual setup key. Open Authenticator, tap +, Enter a setup key. Name: CHALIN03. Paste key, choose Time based, tap Add. 4. Enter its 6 digits on the website, tap Activate Authenticator, save backup codes. 5. Open dashboard, Add a passkey, verify code, use face, finger or phone PIN. Keep codes private.";
async function sendSetupInvitation({branchId,phone,link,sentBy,sourceReference,privileged=false},send=require("./smsAlertService").sendSmsAlertToPhone){
 const common={branchId,phone,smsType:"security_alert",sentBy};
 const invitation=await send({...common,message:"CHALIN03 (1/2): Activate your "+(privileged?"Administrator":"staff")+" account within 24 hours: "+link+" . Follow the next SMS. Keep this link private.",logMessage:"CHALIN03 setup invitation [LINK REDACTED]",sourceReference});
 let instructions={status:"not_sent",ok:false};
 if(invitation.ok){
  try{instructions=await send({...common,message:SETUP_GUIDE,sourceReference:sourceReference+"-guide"});}
  catch(e){instructions={status:"failed",ok:false};}
 }
 return {status:invitation.status,accepted:invitation.ok,guide_status:instructions.status,guide_accepted:instructions.ok};
}
function invitationFeedback(result){
 if(!result.accepted)return "Setup link SMS not accepted. Resend after the cooldown.";
 if(!result.guide_accepted)return "Setup link submitted, but instructions SMS was not accepted.";
 if(result.status==="delivery_unknown"||result.guide_status==="delivery_unknown")return "Setup link and instructions SMS attempted. Delivery is not yet confirmed.";
 return "Setup link and setup instructions SMS submitted. Account is usable only after verification.";
}
module.exports={SETUP_GUIDE,sendSetupInvitation,invitationFeedback};
