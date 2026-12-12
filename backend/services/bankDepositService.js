"use strict";
const invalid=(message,statusCode=400)=>Object.assign(Error(message),{statusCode});
const METHODS=["cash","cheque","transfer","momo","other"];
const SOURCES=["sales_receipts","prior_business_funds","petty_cash","owner_funds","other"];
const today=()=>new Date().toISOString().slice(0,10);
function validDate(v){return /^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;}
function clean(v,max,label,required=true){
 if(v==null)v="";
 if(typeof v!=="string")throw invalid("Invalid "+label+".");
 const s=v.trim().replace(/\s+/g," ");
 if((required&&!s)||s.length>max||/[\u0000-\u001f\u007f]/.test(s))throw invalid("Enter a valid "+label+" (maximum "+max+" characters).");
 return s;
}
const key=v=>v.normalize("NFKC").toLowerCase().replace(/\s+/g," ").trim();
function positiveId(v){const n=Number(v);if(!Number.isSafeInteger(n)||n<1)throw invalid("Invalid record or store.");return n;}
function validateDeposit(b={}){
 const date=clean(b.deposit_date,10,"deposit date");
 if(!validDate(date)||date>today())throw invalid("Deposit date must be valid and cannot be in the future.");
 const amount=String(b.amount??"");
 if(!/^\d{1,12}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0)throw invalid("Enter a positive GHS amount with at most two decimal places.");
 const bank=clean(b.bank_name,120,"bank name"),reference=clean(b.reference,120,"bank transaction reference");
 const bankKey=key(bank),refKey=key(reference);if(bankKey.length>120||refKey.length>120)throw invalid("Bank name or reference is too long.");
 const last4=clean(b.account_last4,4,"account last four digits");
 if(!/^\d{4}$/.test(last4))throw invalid("Enter exactly the last four account digits.");
 if(!METHODS.includes(b.method)||!SOURCES.includes(b.funding_source))throw invalid("Select a valid deposit method and funding source.");
 return {deposit_date:date,bank_name:bank,bank_key:bankKey,bank_branch:clean(b.bank_branch,120,"bank branch or channel"),account_name:clean(b.account_name,150,"account name"),account_last4:last4,reference,reference_key:refKey,amount:Number(amount).toFixed(2),method:b.method,funding_source:b.funding_source,deposited_by:clean(b.deposited_by,150,"depositor name"),purpose:clean(b.purpose,250,"purpose"),notes:clean(b.notes,1000,"notes",false)};
}
function filters(q={}){
 const from=clean(q.from,10,"start date",false),to=clean(q.to,10,"end date",false),bank=clean(q.bank,120,"bank",false),method=clean(q.method,20,"method",false),source=clean(q.source,40,"source",false),status=clean(q.status||"all",20,"status"),search=clean(q.q,120,"search",false);
 if((from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to)||!["all","active","recorded","verified","voided"].includes(status)||(method&&!METHODS.includes(method))||(source&&!SOURCES.includes(source)))throw invalid("Invalid report filters.");
 return {from,to,bank,method,source,status,q:search};
}
const cols="id,DATE_FORMAT(deposit_date,'%Y-%m-%d') deposit_date,bank_name,bank_branch,account_name,account_last4,reference,amount,method,funding_source,deposited_by,purpose,notes,status,recorded_by,recorded_by_name,created_at,verified_by_name,verified_at,verification_reference,voided_by_name,voided_at,void_reason";
function publicRow(r){return {...r,amount:Number(r.amount),created_at:r.created_at?new Date(r.created_at).toISOString():null,verified_at:r.verified_at?new Date(r.verified_at).toISOString():null,voided_at:r.voided_at?new Date(r.voided_at).toISOString():null};}
async function report(database,branch,q={},exportAll=false){
 const f=filters(q),args=[positiveId(branch)],where=["branch_id=?"];
 if(f.from){where.push("deposit_date>=?");args.push(f.from);}
 if(f.to){where.push("deposit_date<=?");args.push(f.to);}
 if(f.bank){where.push("bank_key=?");args.push(key(f.bank));}
 if(f.method){where.push("method=?");args.push(f.method);}
 if(f.source){where.push("funding_source=?");args.push(f.source);}
 if(f.status==="active")where.push("status<>'voided'");else if(f.status!=="all"){where.push("status=?");args.push(f.status);}
 if(f.q){where.push("(bank_name LIKE ? OR reference LIKE ? OR deposited_by LIKE ? OR recorded_by_name LIKE ? OR account_name LIKE ? OR purpose LIKE ?)");args.push(...Array(6).fill("%"+f.q+"%"));}
 const condition=" FROM bank_deposits WHERE "+where.join(" AND ");
 const limit=exportAll?10000:Math.min(100,Math.max(1,Math.trunc(Number(q.limit)||25))),offset=exportAll?0:Math.min(1000000,Math.max(0,Math.trunc(Number(q.offset)||0)));
 const db=await database.getConnection();
 try{
 await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");await db.query("START TRANSACTION READ ONLY");
 const [[t]]=await db.query("SELECT COUNT(*) total_count,COUNT(CASE WHEN status<>'voided' THEN 1 END) active_count,COALESCE(SUM(CASE WHEN status<>'voided' THEN amount ELSE 0 END),0) total_amount,COALESCE(SUM(CASE WHEN status='recorded' THEN amount ELSE 0 END),0) pending_amount,COALESCE(SUM(CASE WHEN status='verified' THEN amount ELSE 0 END),0) verified_amount,COALESCE(SUM(CASE WHEN status='voided' THEN amount ELSE 0 END),0) voided_amount"+condition,args);
 if(exportAll&&Number(t.total_count)>limit)throw invalid("Narrow the date range to export at most 10,000 records.",422);
 const breakdown=async(label,group)=>{const [rows]=await db.query("SELECT "+label+" label,COUNT(*) count,SUM(amount) amount"+condition+" AND status<>'voided' GROUP BY "+group+" ORDER BY "+(group==="deposit_date"?"label DESC":"amount DESC"),args);return rows.map(r=>({...r,amount:Number(r.amount),count:Number(r.count)}));};
 const by_bank=await breakdown("MIN(bank_name)","bank_key"),by_date=await breakdown("DATE_FORMAT(deposit_date,'%Y-%m-%d')","deposit_date"),by_source=await breakdown("funding_source","funding_source"),by_staff=await breakdown("MIN(recorded_by_name)","recorded_by");
 const [banks]=await db.query("SELECT MIN(bank_name) name FROM bank_deposits WHERE branch_id=? GROUP BY bank_key ORDER BY name",[branch]);
 const [rows]=await db.query("SELECT "+cols+condition+" ORDER BY deposit_date DESC,id DESC LIMIT ? OFFSET ?",[...args,limit,offset]);
 await db.commit();
 return {filters:f,totals:Object.fromEntries(Object.entries(t).map(([k,v])=>[k,Number(v)])),by_bank,by_date,by_source,by_staff,banks:banks.map(r=>r.name),rows:rows.map(publicRow),offset,limit};
 }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
}
async function createDeposit(database,branch,user,body,audit){
 const d=validateDeposit(body),b=positiveId(branch),uid=positiveId(user.id),name=clean(user.full_name||user.username||"Staff #"+uid,150,"recorder");
 const db=await database.getConnection();
 try{await db.beginTransaction();
 const [r]=await db.query("INSERT INTO bank_deposits (branch_id,deposit_date,bank_name,bank_key,bank_branch,account_name,account_last4,reference,reference_key,amount,method,funding_source,deposited_by,purpose,notes,recorded_by,recorded_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",[b,d.deposit_date,d.bank_name,d.bank_key,d.bank_branch,d.account_name,d.account_last4,d.reference,d.reference_key,d.amount,d.method,d.funding_source,d.deposited_by,d.purpose,d.notes,uid,name]);
 await audit(db,r.insertId,"BANK_DEPOSIT_RECORDED");await db.commit();return {id:r.insertId};
 }catch(e){await db.rollback().catch(()=>{});if(e.code==="ER_DUP_ENTRY")throw invalid("This bank reference is already recorded in the selected store. Review the existing entry.",409);throw e;}finally{db.release();}
}
async function changeStatus(database,branch,user,id,action,body,audit){
 if(String(user.role).toLowerCase()!=="admin")throw invalid("Administrator access required.",403);
 const b=positiveId(branch),uid=positiveId(user.id),record=positiveId(id),name=clean(user.full_name||user.username||"Staff #"+uid,150,"reviewer");
 if(!["verify","void"].includes(action))throw invalid("Invalid action.");
 const evidence=action==="verify"?clean(body.verification_reference,150,"bank statement reference"):clean(body.reason,500,"cancellation reason");
 const db=await database.getConnection();
 try{await db.beginTransaction();
 const [[r]]=await db.query("SELECT status,recorded_by FROM bank_deposits WHERE branch_id=? AND id=? FOR UPDATE",[b,record]);
 if(!r)throw invalid("Deposit not found in this store.",404);
 if(r.status==="voided"||(action==="verify"&&r.status!=="recorded"))throw invalid("This deposit cannot be changed again.",409);
 if(action==="verify"){
 if(Number(r.recorded_by)===uid)throw invalid("A different administrator must verify this deposit.",409);
 await db.query("UPDATE bank_deposits SET status='verified',verified_by=?,verified_by_name=?,verified_at=UTC_TIMESTAMP(),verification_reference=? WHERE id=? AND branch_id=?",[uid,name,evidence,record,b]);
 }else await db.query("UPDATE bank_deposits SET status='voided',voided_by=?,voided_by_name=?,voided_at=UTC_TIMESTAMP(),void_reason=? WHERE id=? AND branch_id=?",[uid,name,evidence,record,b]);
 await audit(db,record,action==="verify"?"BANK_DEPOSIT_VERIFIED":"BANK_DEPOSIT_VOIDED");await db.commit();return {id:record,status:action==="verify"?"verified":"voided"};
 }catch(e){await db.rollback().catch(()=>{});throw e;}finally{db.release();}
}
module.exports={validateDeposit,filters,report,createDeposit,changeStatus};
