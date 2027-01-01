"use strict";
// Create-only, controlled Railway predeploy. Never modify a count, stock,
// user record or approval. Application runtime DDL is suppressed in production.
const mysql=require("mysql2/promise");
const {SCHEMA,TABLES}=require("../services/sparePartsBlindCountSchema");
const LOCK="chalin03:private-blind-counts-v1";
function configuration(env=process.env){
 const val=(primary,secondary)=>env[primary]||env[secondary];
 const host=val("DB_HOST","MYSQLHOST"),user=val("DB_USER","MYSQLUSER");
 const password=val("DB_PASSWORD","MYSQLPASSWORD"),database=val("DB_NAME","MYSQLDATABASE");
 if(!host||!user||!password||!database)throw Error("Approved migration database identity unavailable.");
 if(env.CHALIN03_EXPECTED_DATABASE&&database!==env.CHALIN03_EXPECTED_DATABASE)throw Error("Blind count migration database identity mismatch.");
 const ssl=String(env.DB_SSL||"").toLowerCase()==="true"?
   env.DB_SSL_CA_BASE64?{ca:Buffer.from(env.DB_SSL_CA_BASE64,"base64").toString("utf8"),rejectUnauthorized:true}:
   {rejectUnauthorized:!["false","0","off","no"].includes(String(env.DB_SSL_REJECT_UNAUTHORIZED||"true").toLowerCase())}:undefined;
 return {host,user,password,database,ssl,port:Number(val("DB_PORT","MYSQLPORT")||3306),connectTimeout:15000};
}
function assertBackup(env=process.env){
 if(env.NODE_ENV==="production"&&(!["true","yes","1"].includes(String(env.CHALIN03_SIGNED_BACKUP_CONFIRMED||"").toLowerCase())||!/^[a-f0-9]{64}$/i.test(String(env.MIGRATION_BACKUP_SHA256||"").trim())))
  throw Error("Private stock counts require the existing confirmed signed production backup.");
}
async function applyAndVerify(connection,database){
 const [[db]]=await connection.query("SELECT DATABASE() AS name");
 if(!db?.name||db.name!==database)throw Error("Blind count migration database identity mismatch.");
 const [[lock]]=await connection.query("SELECT GET_LOCK(?,30) AS acquired",[LOCK]);
 if(Number(lock?.acquired)!==1)throw Error("Blind count migration lock unavailable.");
 try{
  for(const statement of SCHEMA)await connection.query(statement);
  const [columns]=await connection.query(
   "SELECT TABLE_NAME,COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ("+TABLES.map(()=>"?").join(",")+")",TABLES);
  const required={
   spare_parts_blind_counts:["id","branch_id","status","created_by","submitted_by","reviewed_by"],
   spare_parts_blind_count_items:["count_id","product_id","counted_qty","expected_qty"],
   spare_parts_blind_count_shares:["id","count_id","viewer_id","granted_by","granted_at","revoked_by","revoked_at"],
   spare_parts_blind_count_context:["count_id","stock_date","source_kind","fingerprint","later_products_json"],
   spare_parts_blind_count_evidence:["id","count_id","product_id","source","page","evidence_position","status","printed_qty","counted_qty"]
  };
  const names=new Set(columns.map(row=>row.TABLE_NAME+"."+row.COLUMN_NAME));
  for(const [table,fields] of Object.entries(required)){
   for(const field of fields)if(!names.has(table+"."+field))throw Error("Missing blind count schema column: "+table+"."+field);
  }
  const [fk]=await connection.query("SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='spare_parts_blind_count_shares' AND REFERENCED_TABLE_NAME='spare_parts_blind_counts' AND DELETE_RULE='CASCADE'");
  if(!fk.length)throw Error("Blind count sharing parent constraint missing.");
  console.log("CHALIN03 private stock count schema verified. Existing counts and inventory unchanged.");
 }finally{await connection.query("SELECT RELEASE_LOCK(?)",[LOCK]);}
}
async function run(){
 require("dotenv").config();
 assertBackup();
 const expected=configuration(),connection=await mysql.createConnection(expected);
 try{await applyAndVerify(connection,expected.database);}finally{await connection.end();}
}
if(require.main===module)run().catch(error=>{console.error("Private stock count predeploy failed:",error.message);process.exitCode=1;});
module.exports={applyAndVerify,assertBackup,configuration};

