"use strict";
// One-off removal of an unused, incorrectly registered MoMo account only.
// No blanket DELETE, no foreign-key disabling, no removal of financial history.
const TARGET_NAME="Agyapong Charles",TARGET_BRANCH="MAIN";
async function inspect(connection,lock=false){
 const [rows]=await connection.query("SELECT a.id,a.branch_id,a.account_name FROM treasury_accounts a JOIN branches b ON b.id=a.branch_id WHERE a.kind='momo' AND LOWER(TRIM(a.account_name))=LOWER(?) AND b.branch_code=?"+(lock?" FOR UPDATE":""),[TARGET_NAME,TARGET_BRANCH]);
 if(rows.length!==1)throw Error("Expected exactly one matching MoMo account in MAIN; no changes made.");
 const a=rows[0];
 const [[movements]]=await connection.query("SELECT COUNT(*) n FROM treasury_movements WHERE branch_id=? AND account_id=?",[a.branch_id,a.id]);
 const [[reconciliations]]=await connection.query("SELECT COUNT(*) n FROM treasury_reconciliations WHERE branch_id=? AND account_id=?",[a.branch_id,a.id]);
 return {id:a.id,branch_id:a.branch_id,account_name:a.account_name,movements:Number(movements.n),reconciliations:Number(reconciliations.n)};
}
async function clearUnusedAccount(connection,{expectedId,backup,writeAudit}){
 if(!Number.isSafeInteger(expectedId)||expectedId<1||!backup?.id||!backup?.createdAt||!backup?.sha256||!backup?.reference||typeof writeAudit!=="function")throw Error("Explicit account ID, verified backup and audit writer required.");
 const age=Date.now()-Date.parse(backup.createdAt);if(!Number.isFinite(age)||age<0||age>3600000||!/^[a-f0-9]{64}$/i.test(backup.sha256))throw Error("Fresh verified backup required.");
 await connection.beginTransaction();
 try{
  const target=await inspect(connection,true);
  if(Number(target.id)!==expectedId||target.movements||target.reconciliations)throw Error("Account identity differs or financial history exists. No deletion; use the audited correction workflow.");
  const [result]=await connection.query("DELETE FROM treasury_accounts WHERE id=? AND branch_id=? AND kind='momo' AND LOWER(TRIM(account_name))=LOWER(?)",[target.id,target.branch_id,TARGET_NAME]);
  if(result.affectedRows!==1)throw Error("Expected exactly one account removal.");
  if(!await writeAudit(connection,target,backup))throw Error("Audit write failed.");
  await connection.commit();return {removed:true,id:target.id,branch_id:target.branch_id};
 }catch(e){await connection.rollback();throw e;}
}
async function run(){
 const {pool}=require("../config/db"),{writeAuditEvent}=require("../services/auditTrailService");
 const connection=await pool.getConnection();try{
  const [[db]]=await connection.query("SELECT DATABASE() selected");
  if(!process.env.CHALIN03_EXPECTED_DATABASE||db.selected!==process.env.CHALIN03_EXPECTED_DATABASE)throw Error("Selected database must match explicit expected database.");
  if(!process.argv.includes("--apply")){console.log(JSON.stringify({dry_run:true,...await inspect(connection)}));return;}
  if(process.env.NODE_ENV!=="production"||process.env.CHALIN03_EMPTY_MOMO_CLEAR_APPROVED!=="true"||process.env.CHALIN03_SIGNED_BACKUP_VERIFIED!=="true")throw Error("Explicit production cleanup and verified backup approval required.");
  const backup={id:process.env.MIGRATION_BACKUP_ID,createdAt:process.env.MIGRATION_BACKUP_CREATED_AT,sha256:process.env.MIGRATION_BACKUP_SHA256,reference:process.env.MIGRATION_BACKUP_REFERENCE};
  const result=await clearUnusedAccount(connection,{expectedId:Number(process.env.CHALIN03_MOMO_ACCOUNT_ID),backup,writeAudit:(conn,target,evidence)=>writeAuditEvent({connection:conn,branchId:target.branch_id,workspaceCode:"spare_parts",entityType:"treasury_momo",entityId:String(target.id),action:"TREASURY_UNUSED_ACCOUNT_REMOVED",details:"Explicitly authorised removal of unused MoMo account",severity:"notice",metadata:{backup_id:evidence.id,account_name:TARGET_NAME}})});
  console.log(JSON.stringify(result));
 }finally{connection.release();await pool.end();}
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={inspect,clearUnusedAccount};
