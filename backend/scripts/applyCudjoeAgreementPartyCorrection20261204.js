"use strict";
require("dotenv").config();
const crypto=require("node:crypto");
const {pool}=require("../config/db");
const {writeAuditEvent}=require("../services/auditTrailService");
const {nameForRole}=require("../services/equipmentFinanceDocumentPartyNamesService");
const TARGET={agreement:"ESA-20261204062744-5403",original:"EFA-20261204062949-6353",checksum:"5dda47c02703f2130a77c5ea8d04bb8fca6ce24ce421709201d1f18a7043fa40",buyer:"CUDJOE EMMANUEL",asset:"EXC-024",reference:"CUDJOE-PARTY-NAMES-20261204",names:{buyer_witness:"Eric Acquah",guarantor:"Isaac Tetteh"}};
const sha=s=>crypto.createHash("sha256").update(s).digest("hex");
function requireExact(condition,message){if(!condition)throw Error("Scoped party correction refused: "+message);}
async function run(){
 if(process.env.NODE_ENV!=="production"){console.log("Party correction skipped outside production.");return;}
 const db=await pool.getConnection();let locked=false;
 try{
  const [[lock]]=await db.query("SELECT GET_LOCK(?,20) AS acquired",["chalin03:cudjoe:party-names:20261204"]);
  requireExact(Number(lock.acquired)===1,"lock unavailable");locked=true;
  await db.beginTransaction();
  const [rows]=await db.query(`SELECT a.id,a.agreement_number,a.customer_name_snapshot,a.total_amount,a.deposit_required,a.financed_amount,asset.asset_code,d.id AS document_id,d.snapshot_json,d.snapshot_checksum,d.template_version FROM equipment_sale_agreements a JOIN fleet_assets asset ON asset.id=a.asset_id JOIN equipment_finance_issued_documents d ON d.agreement_id=a.id WHERE a.agreement_number=? AND d.document_number=? AND d.document_type='installment_agreement' AND a.sale_type='installment' AND d.archived_at IS NULL FOR UPDATE`,[TARGET.agreement,TARGET.original]);
  requireExact(rows.length===1,"original agreement not uniquely identified");
  const row=rows[0],raw=String(row.snapshot_json);
  requireExact(row.customer_name_snapshot.trim().toUpperCase()===TARGET.buyer&&row.asset_code===TARGET.asset,"buyer or machine mismatch");
  requireExact(row.snapshot_checksum===TARGET.checksum&&sha(raw)===TARGET.checksum,"original document integrity mismatch");
  const [existing]=await db.query("SELECT id,document_number,snapshot_json,snapshot_checksum FROM equipment_finance_issued_documents WHERE agreement_id=? AND JSON_UNQUOTE(JSON_EXTRACT(snapshot_json,'$.document_revision.reference'))=? AND archived_at IS NULL FOR UPDATE",[row.id,TARGET.reference]);
  requireExact(existing.length<=1,"multiple prior corrections");
  if(existing.length){const prior=JSON.parse(existing[0].snapshot_json);requireExact(sha(String(existing[0].snapshot_json))===existing[0].snapshot_checksum&&prior.document_party_names?.buyer_witness===TARGET.names.buyer_witness&&prior.document_party_names?.guarantor===TARGET.names.guarantor,"existing correction differs");await db.commit();console.log("PARTY_CORRECTION_VERIFIED "+existing[0].document_number);return;}
  requireExact(Number(row.total_amount)===2300000&&Number(row.deposit_required)===800000&&Number(row.financed_amount)===1500000,"financial terms changed");
  const snapshot=JSON.parse(raw);
  requireExact(snapshot.reconciliation?.consistent&&snapshot.policy?.legal_review_status==="approved","original document not approved and reconciled");
  requireExact(!nameForRole(snapshot,"buyer_witness",snapshot.signatures?.find(s=>s.signer_role==="buyer_witness"))&&!nameForRole(snapshot,"guarantor",snapshot.signatures?.find(s=>s.signer_role==="guarantor")),"original names not blank");
  requireExact(snapshot.schedule?.length===9&&snapshot.schedule.reduce((sum,r)=>sum+Math.round(Number(r.scheduled_amount)*100),0)===150000000,"original schedule mismatch");
  snapshot.document_party_names={...TARGET.names};
  snapshot.agreement.guarantor_name=TARGET.names.guarantor;
  snapshot.agreement.kyc_guarantor_name=TARGET.names.guarantor;
  snapshot.agreement.guarantor_verified=false;
  snapshot.document_revision={reference:TARGET.reference,kind:"party_names",original_document_number:TARGET.original,corrected_fields:["buyer_witness_name","guarantor_name"],customer_acceptance:"pending_new_signature",description:"Corrected printed party names only; original document retained; fresh signatures required"};
  snapshot.generated_at=new Date().toISOString();
  snapshot.signatures=[];
  snapshot.company.authorised_seller_signature_data_url=null;
  const number="EFA-"+new Date().toISOString().replace(/[-:TZ.]/g,"").slice(0,14)+"-"+crypto.randomInt(0,10000).toString().padStart(4,"0");
  const json=JSON.stringify(snapshot);
  const [insert]=await db.query("INSERT INTO equipment_finance_issued_documents (document_number,agreement_id,document_type,document_format,template_version,snapshot_json,snapshot_checksum,issued_by) VALUES (?,?,'installment_agreement','pdf',?,?,?,NULL)",[number,row.id,row.template_version,json,sha(json)]);
  await writeAuditEvent({connection:db,action:"FINANCE_AGREEMENT_PARTY_NAMES_CORRECTED",entityType:"equipment_sale_agreement",entityId:row.id,details:"User-requested correction of unsigned printed witness and guarantor names; original preserved.",metadata:{original_document:TARGET.original,corrected_document:number,corrected_document_id:insert.insertId,reference:TARGET.reference,fields:["buyer_witness_name","guarantor_name"],fresh_signatures_required:true}});
  await db.commit();console.log("PARTY_CORRECTION_ISSUED "+number+" id="+insert.insertId);
 }catch(error){await db.rollback();throw error;}finally{if(locked)await db.query("SELECT RELEASE_LOCK(?)",["chalin03:cudjoe:party-names:20261204"]);db.release();}
}
if(require.main===module)run().catch(e=>{console.error("PARTY_CORRECTION_FAILED",e.message);process.exitCode=1;}).finally(()=>pool.end());
