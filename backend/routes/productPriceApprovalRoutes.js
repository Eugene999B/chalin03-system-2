"use strict";

const express = require("express");
const crypto = require("node:crypto");
const {pool} = require("../config/db");
const {writeAuditEvent} = require("../services/auditTrailService");
const {BOSS_NAME,hasVerifiedBossIdentity}=require("../services/saleDiscountAuthorizationService");
const {sendOwnerSmsAlert}=require("../services/smsAlertService");
const {notifyPriceChange,recordManagerRoleAlerts,recordManagerStakeholderAlerts}=require("../services/priceChangeStakeholderSms");
const {operationalApprovalExecutionMiddleware} = require("../middleware/operationalApprovalExecutionMiddleware");
const {createOperationalRequest,hashPayload} = require("../services/operationalApprovalService");
const {
  canChangeMasterPriceDirectly,priceSnapshot,proposedPriceSnapshot,
  changedPriceFields,validatePriceChange,changeSummary,normalizePrice
} = require("../services/productPriceApprovalPolicy");

const router=express.Router();
const idValue=value=>{const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;};
const errorResponse=(res,status,code,message)=>res.status(status).json({status:"error",code,message});
const branchIdOf=req=>idValue(req.user?.branch_id);
const reasonText=value=>String(value||"").trim().slice(0,1000);

async function lockProduct(connection,productId,branchId){
  const [rows]=await connection.query(
    "SELECT id,branch_id,name,cost_price,selling_price,is_active FROM products "+
    "WHERE id=? AND branch_id=? AND is_active=1 LIMIT 1 FOR UPDATE",
    [productId,branchId]);
  return rows[0]||null;
}

async function queuePriceRequest(req, connection, product, after, reason){
  const branchId=branchIdOf(req);
  const before=priceSnapshot(product);
  const cleanReason=reasonText(reason);
  if(cleanReason.length<12){
    const e=new Error("Explain why the price must change (at least 12 characters).");
    e.statusCode=400;e.code="PRICE_CHANGE_REASON_REQUIRED";throw e;
  }
  const changed=changedPriceFields(before,after);
  if(!changed.length){
    const e=new Error("Choose a different cost or selling price.");
    e.statusCode=400;e.code="PRICE_UNCHANGED";throw e;
  }
  const [active]=await connection.query(
    "SELECT id FROM audit_unlock_requests WHERE branch_id=? "+
    "AND approval_kind='product_price_change' AND entity_type='product' "+
    "AND entity_id=? AND status='pending' AND execution_status IN ('pending','executing') "+
    "AND (expires_at IS NULL OR expires_at>NOW()) LIMIT 1 FOR UPDATE",
    [branchId,product.id]);
  if(active.length){
    const e=new Error("This product already has a pending price request. Review or reject it before submitting a new one.");
    e.statusCode=409;e.code="PRODUCT_PRICE_REQUEST_ALREADY_PENDING";throw e;
  }
  return createOperationalRequest({
    req,connection,branchId,
    approvalKind:"product_price_change",entityType:"product",entityId:product.id,
    // The legacy request_area enum groups stock operations; approval_kind remains authoritative.
    requestArea:"stock",periodLabel:"Master price approval — "+product.name,
    requestedAction:"Change "+product.name+": "+changeSummary(before,after),
    reason:cleanReason,amount:Number(after.selling_price),
    payload:{product_id:Number(product.id),product_name:product.name,before,after,price_fields:changed},
    notificationMessage:(req.user?.full_name||req.user?.username||"Employee")+
      " requested master price change for "+product.name+" ("+changeSummary(before,after)+
      "). Authorized administrator or manager review required."
  });
}

// Explicit manager price changes only; no permission expansion for purchases,
// restocking, discounts or approval of another employee's request.
async function applyManagerPrice({req,connection,product,after,reason}){
  const branchId=branchIdOf(req), actorId=idValue(req.user?.id);
  if(req.user?.role!=="manager"||!actorId||!branchId||Number(product.branch_id)!==branchId)throw Object.assign(new Error("Manager price change is restricted to your assigned store."),{statusCode:403,code:"MANAGER_PRICE_SCOPE"});
  const before=priceSnapshot(product), cleanReason=reasonText(reason);
  if(cleanReason.length<12)throw Object.assign(new Error("Explain the price change in at least 12 characters."),{statusCode:400,code:"PRICE_CHANGE_REASON_REQUIRED"});
  const [bosses]=await connection.query("SELECT id,full_name,role,is_active FROM users WHERE LOWER(TRIM(full_name))=? AND is_active=1 LIMIT 2",[BOSS_NAME]);
  const boss=bosses[0];
  if(!hasVerifiedBossIdentity(boss,bosses))throw Object.assign(new Error("The Boss notification account could not be verified. Contact the administrator."),{statusCode:409,code:"PRICE_ALERT_OWNER_UNVERIFIED"});
  const reference="manager-price-"+crypto.randomUUID();
  const actor=String(req.user.full_name||req.user.username||"Manager").slice(0,100);
  const store=String(req.user.branch_name||"Store "+branchId).slice(0,100);
  const summary=changeSummary(before,after);
  const message=actor+" changed "+product.name+" at "+store+": "+summary+". Reason: "+cleanReason;
  await connection.query("UPDATE products SET cost_price=?,selling_price=? WHERE id=? AND branch_id=?",[after.cost_price,after.selling_price,product.id,branchId]);
  await writeAuditEvent({req,connection,branchId,userId:actorId,action:"MANAGER_PRODUCT_MASTER_PRICE_CHANGE",details:message,workspaceCode:"spare_parts",entityType:"product",entityId:String(product.id),actionType:"product_price_direct",outcome:"success",severity:"high",metadata:{reference,before,after,reason:cleanReason,boss_user_id:boss.id}});
  // The in-app alert and price change are committed together. No silent changes.
  await connection.query("INSERT INTO notifications (notification_key,workspace_code,branch_id,target_user_id,category,notification_type,severity,title,message,action_path,source_type,source_reference,status,auto_generated,occurred_at,metadata_json,created_by) VALUES (?,'spare_parts',?,?,'approval','approval_request','high',?,?,'/products','product_price_change',?,'active',TRUE,NOW(),?,?)",[reference,branchId,boss.id,"Manager changed product price",message.slice(0,1200),reference,JSON.stringify({product_id:product.id,before,after,reason:cleanReason,manager_id:actorId}),actorId]);
  await recordManagerRoleAlerts(connection,{branchId,actorId,reference,title:"Manager changed product price",message,actionPath:"/products",sourceType:"product_price_change",metadata:{product_id:product.id,before,after,reason:cleanReason,manager_id:actorId}});
  return {reference,branchId,actorId,before,after,message};
}
async function notifyManagerPriceOwner(change,send=sendOwnerSmsAlert){
  try{
    const result=await send({branchId:change.branchId,message:"CHALIN03: "+change.message,smsType:"security_alert",sentBy:change.actorId,sourceReference:change.reference,ownerOnly:true});
    return {in_app:"recorded",sms:result.status||"unknown"};
  }catch{return {in_app:"recorded",sms:"unknown"};}
}
async function managerPriceResponse(req,res,connection,product,after,reason){
  const change=await applyManagerPrice({req,connection,product,after,reason});
  await connection.commit();
  const notification=await notifyPriceChange(change);
  return res.json({status:"success",pending_approval:false,product_id:product.id,old_prices:change.before,new_prices:change.after,notification,message:"Price updated immediately. Boss, administrator and auditor alerts recorded; stakeholder SMS status: "+notification.status+". Other product details were not changed."});
}

async function sendRequest(req,res){
  const branchId=branchIdOf(req),productId=idValue(req.params.id);
  if(!branchId||!productId)return errorResponse(res,400,"STORE_OR_PRODUCT_REQUIRED","Choose a product in your signed-in store.");
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const product=await lockProduct(connection,productId,branchId);
    if(!product){
      await connection.rollback();
      return errorResponse(res,404,"PRODUCT_NOT_FOUND","Product not found in this store.");
    }
    const proposed=validatePriceChange({product,values:req.body||{}});
    if(!proposed.ok){
      await connection.rollback();
      return errorResponse(res,400,proposed.code,proposed.message);
    }
    if(req.user?.role==="manager")return await managerPriceResponse(req,res,connection,product,proposed.after,req.body?.reason);
    const result=await queuePriceRequest(req,connection,product,proposed.after,req.body?.reason);
    await connection.commit();
    return res.status(result.duplicate?200:201).json({
      status:"success",pending_approval:true,
      message:"Price change submitted for approval. The live product prices are unchanged.",
      request:{id:result.request.id,request_code:result.request.request_code},
      old_prices:proposed.before,proposed_prices:proposed.after
    });
  }catch(e){
    await connection.rollback().catch(()=>{});
    if(!e.statusCode)console.error("Product price request failed",{code:e.code||"UNKNOWN",errno:e.errno||null});
    return errorResponse(res,e.statusCode||500,e.statusCode?e.code:"PRICE_REQUEST_FAILED",
      e.statusCode?e.message:"Could not send price change for approval.");
  }finally{connection.release();}
}

// Prevent a manager from laundering a direct price change through PUT /products/:id.
// The regular product handler still updates metadata when prices are unchanged.
async function interceptUnapprovedPut(req,res,next){
  if(await canChangeMasterPriceDirectly(req.user))return next();
  if(!["admin","manager","auditor"].includes(String(req.user?.role||"").toLowerCase()))return next();
  const branchId=branchIdOf(req),productId=idValue(req.params.id);
  if(!branchId||!productId)return errorResponse(res,400,"STORE_OR_PRODUCT_REQUIRED","Select a valid product and store.");
  const connection=await pool.getConnection();
  try{
    await connection.beginTransaction();
    const product=await lockProduct(connection,productId,branchId);
    if(!product){
      await connection.rollback();
      return errorResponse(res,404,"PRODUCT_NOT_FOUND","Product not found in this store.");
    }
    const nextPrice=proposedPriceSnapshot(product,{
      cost_price:req.body?.cost_price,selling_price:req.body?.selling_price
    });
    if(!nextPrice){
      await connection.rollback();
      return errorResponse(res,400,"PRICE_INVALID","Enter valid prices in Ghana cedis.");
    }
    if(!changedPriceFields(priceSnapshot(product),nextPrice).length){
      await connection.commit();
      return next();
    }
    if(req.user?.role==="manager")return await managerPriceResponse(req,res,connection,product,nextPrice,req.body?.price_change_reason);
    const created=await queuePriceRequest(req,connection,product,nextPrice,req.body?.price_change_reason);
    await connection.commit();
    return res.status(202).json({
      status:"success",pending_approval:true,
      message:"Your proposed price change was sent for approval. No product details or prices were changed. Edit other product details separately.",
      request:{id:created.request.id,request_code:created.request.request_code},
      old_prices:priceSnapshot(product),proposed_prices:nextPrice
    });
  }catch(e){
    await connection.rollback().catch(()=>{});
    return errorResponse(res,e.statusCode||500,e.code||"PRICE_EDIT_GUARD_FAILED",
      e.statusCode?e.message:"The price edit could not be processed safely.");
  }finally{connection.release();}
}

// The approval token is installed and verified by operationalApprovalExecutionMiddleware,
// including reviewed-by, request-kind, matching route, request hash and a one-time token.
// This action itself locks the approval and product atomically before changing prices.
async function applyApprovedPrice(req,res){
  if(req.approvalExecution?.approval_kind!=="product_price_change"){
    return errorResponse(res,403,"PRICE_APPROVAL_EXECUTION_REQUIRED",
      "Master prices can only be applied through a protected approved request.");
  }
  try{
    return res.json(await executeApprovedPrice({req,branchId:branchIdOf(req),productId:req.params.id,approvalId:req.approvalExecution.request_id,approvedBy:req.approvalExecution.approved_by,executionToken:req.get("x-chalin-approval-execution")}));
  }catch(e){
    return errorResponse(res,e.statusCode||500,e.statusCode?e.code:"PRICE_EXECUTION_FAILED",e.statusCode?e.message:"Could not apply the approved price safely.");
  }
}

// Both the legacy protected endpoint and the server-side approval use this transaction.
async function executeApprovedPrice({req,branchId,productId,approvalId,approvedBy,executionToken,dbPool=pool}){
  branchId=idValue(branchId);productId=idValue(productId);approvalId=idValue(approvalId);approvedBy=idValue(approvedBy);
  if(!branchId||!productId||!approvalId||!approvedBy||!(/^[a-f0-9]{64}$/i.test(String(executionToken||"")))){
    throw Object.assign(new Error("Invalid price approval context."),{statusCode:403,code:"INVALID_APPROVAL_CONTEXT"});
  }
  const tokenHash=crypto.createHash("sha256").update(executionToken).digest("hex");
  const connection=await dbPool.getConnection();
  try{
    await connection.beginTransaction();
    const [requests]=await connection.query(
      "SELECT id,branch_id,entity_id,requested_by,reviewed_by,status,execution_status,"+
      "approval_kind,reason,approval_payload_json,approval_payload_hash,execution_token_hash FROM audit_unlock_requests "+
      "WHERE id=? LIMIT 1 FOR UPDATE",[approvalId]);
    const approval=requests[0];
    if(!approval||approval.approval_kind!=="product_price_change"||
      approval.status!=="approved"||approval.execution_status!=="executing"||
      Number(approval.branch_id)!==branchId||Number(approval.entity_id)!==productId||
      Number(approval.reviewed_by)!==approvedBy||
      !/^[a-f0-9]{64}$/i.test(String(approval.execution_token_hash||""))||
      !crypto.timingSafeEqual(Buffer.from(tokenHash,"hex"),Buffer.from(approval.execution_token_hash,"hex"))||
      Number(approval.requested_by)===Number(approval.reviewed_by)){
      const e=new Error("The approval is invalid, already executed or belongs to a different product/store.");
      e.statusCode=409;e.code="INVALID_PRICE_APPROVAL";throw e;
    }
    const payload=typeof approval.approval_payload_json==="string"
      ?JSON.parse(approval.approval_payload_json):approval.approval_payload_json;
    if(!payload||hashPayload(payload)!==approval.approval_payload_hash||
       Number(payload.product_id)!==productId){
      const e=new Error("Approved price evidence failed its integrity check.");
      e.statusCode=409;e.code="PRICE_APPROVAL_INTEGRITY_FAILED";throw e;
    }
    const product=await lockProduct(connection,productId,branchId);
    if(!product){
      const e=new Error("The product is no longer available for a price change.");
      e.statusCode=409;e.code="PRICE_PRODUCT_NO_LONGER_ACTIVE";throw e;
    }
    const current=priceSnapshot(product),before=payload.before,after=payload.after;
    // A duplicate request for prices already in force must not rewrite the product.
    if(current.cost_price===after?.cost_price&&current.selling_price===after?.selling_price){
      const result={status:"success",message:"These exact prices are already active. No further price change was made.",product_id:productId,old_prices:current,new_prices:current,already_applied:true};
      await writeAuditEvent({req,connection,branchId,userId:approvedBy,action:"PRODUCT_PRICE_APPROVAL_ALREADY_APPLIED",details:result.message,workspaceCode:"spare_parts",entityType:"product",entityId:String(productId),outcome:"success",severity:"notice",metadata:{approval_id:approvalId,already_applied:true,prices:current}});
      await connection.query("UPDATE audit_unlock_requests SET execution_status='executed',executed_at=NOW(),execution_result_json=?,execution_error=NULL,execution_token_hash=NULL WHERE id=? AND execution_status='executing'",[JSON.stringify(result),approvalId]);
      await connection.commit();return result;
    }
    if(current.cost_price!==before?.cost_price||current.selling_price!==before?.selling_price){
      const e=new Error("Current prices are GHS "+current.cost_price+" cost and GHS "+current.selling_price+" selling. This request is outdated; reject it rather than overwrite newer prices.");
      e.statusCode=409;e.code="STALE_PRICE_APPROVAL";throw e;
    }
    if(normalizePrice(after?.cost_price)!==after?.cost_price||
      normalizePrice(after?.selling_price)!==after?.selling_price||
      !changedPriceFields(current,after).length){
      const e=new Error("The approved price values are invalid.");
      e.statusCode=409;e.code="INVALID_APPROVED_PRICE";throw e;
    }
    await connection.query(
      "UPDATE products SET cost_price=?,selling_price=? WHERE id=? AND branch_id=?",
      [after.cost_price,after.selling_price,productId,branchId]
    );
    await writeAuditEvent({
      req,connection,branchId,userId:approvedBy,
      action:"APPROVED_PRODUCT_MASTER_PRICE_CHANGE",
      details:product.name+" — "+changeSummary(current,after)+
        "; requested by "+approval.requested_by+
        ", approved by "+approvedBy,
      workspaceCode:"spare_parts",entityType:"product",entityId:String(productId),
      actionType:"product_price_approved",outcome:"success",severity:"high",
      metadata:{approval_id:approvalId,before:current,after,
        requested_by:approval.requested_by,approved_by:approval.reviewed_by}
    });
    const managerReviewer=(req.approvalExecution?.reviewer_role||req.user?.role)==="manager";
    const reviewerName=req.approvalExecution?.reviewer_name||req.user?.full_name||req.user?.username||"#"+approvedBy;
    const managerAlert=managerReviewer?{branchId,actorId:approvedBy,reference:"manager-approved-price-"+approvalId,title:"Manager approved staff price change",message:reviewerName+" approved "+product.name+" at "+(req.user?.branch_name||"Store "+branchId)+": "+changeSummary(current,after)+"; requested by employee #"+approval.requested_by+". Reason: "+(approval.reason||"Recorded in request "+approvalId),actionPath:"/products",sourceType:"product_price_change",metadata:{approval_id:approvalId,product_id:productId,before:current,after,manager_id:approvedBy,requested_by:approval.requested_by,reason:approval.reason||null}}:null;
    if(managerAlert)await recordManagerStakeholderAlerts(connection,managerAlert);
    await connection.query(
      "UPDATE audit_unlock_requests SET execution_status='executed',executed_at=NOW(),"+
      "execution_result_json=?,execution_error=NULL,execution_token_hash=NULL "+
      "WHERE id=? AND execution_status='executing'",
      [JSON.stringify({product_id:productId,old_prices:current,new_prices:after}),approvalId]
    );
    await connection.commit();
    const notification=await notifyPriceChange(managerAlert||{branchId,actorId:approvedBy,reference:"approved-price-"+approvalId,message:product.name+": "+changeSummary(current,after)+"; requested by #"+approval.requested_by+", approved by "+reviewerName});
    return {notification,status:"success",message:managerAlert?"Price changed; Boss, administrator and auditor alerts recorded. Stakeholder SMS status: "+notification.status+".":"Approved price change is now active. Historical receipts remain untouched.",
      product_id:productId,old_prices:current,new_prices:after};
  }catch(e){
    await connection.rollback().catch(()=>{});
    throw e;
  }finally{connection.release();}
}

router.post("/:id/price-change-request",sendRequest);
router.post("/:id/approved-price",operationalApprovalExecutionMiddleware,applyApprovedPrice);
router.put("/:id",interceptUnapprovedPut);

module.exports={router,queuePriceRequest,interceptUnapprovedPut,applyApprovedPrice,executeApprovedPrice,applyManagerPrice,notifyManagerPriceOwner};
