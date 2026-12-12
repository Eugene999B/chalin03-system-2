"use strict";
// Reviewed additive migration. Run only after production backup verification.
// Never changes existing installment balances, dates, receipts or documents.
const mysql=require("mysql2/promise");
require("dotenv").config();
// Standalone pre-deploy runner: importing the application pool would start
// an idle-cleanup timer and prevent this one-shot migration from exiting.
function getSslConfig(){
 const enabled=String(process.env.DB_SSL||"").trim().toLowerCase();
 if(enabled==="false")return false;
 if(enabled!=="true")return undefined;
 const ca=String(process.env.DB_SSL_CA_BASE64||"").trim();
 return ca?{ca:Buffer.from(ca,"base64").toString("utf8"),rejectUnauthorized:true}
 :{rejectUnauthorized:!["false","0","off","no"].includes(String(process.env.DB_SSL_REJECT_UNAUTHORIZED||"true").trim().toLowerCase())};
}
function config(){
 const required=(a,b)=>{const v=process.env[a]||process.env[b];if(!v)throw Error("Missing required database variable "+a);return v;};
 return {host:required("DB_HOST","MYSQLHOST"),port:Number(process.env.DB_PORT||process.env.MYSQLPORT||3306),user:required("DB_USER","MYSQLUSER"),password:required("DB_PASSWORD","MYSQLPASSWORD"),database:required("DB_NAME","MYSQLDATABASE"),ssl:getSslConfig(),connectTimeout:15000,timezone:"Z"};
}
const LOCK="chalin03:finance:gps-manual-schedule";
const additions=[
 ["hire_customers","gps_address","VARCHAR(20) NULL"],
 ["equipment_credit_application_kyc","customer_gps_address_snapshot","VARCHAR(20) NULL"],
 ["equipment_sale_agreements","customer_gps_address_snapshot","VARCHAR(20) NULL"],
 ["equipment_credit_applications","manual_schedule_json","JSON NULL"],
 ["equipment_sales_quotations","manual_schedule_json","JSON NULL"]
];
const enums=[
 ["equipment_credit_applications","proposed_frequency","NOT NULL DEFAULT 'monthly'"],
 ["equipment_sales_quotations","proposed_frequency","NOT NULL DEFAULT 'monthly'"],
 ["equipment_sale_agreements","payment_frequency","NULL DEFAULT NULL"]
];
async function migrate(){
 if(process.env.NODE_ENV!=="production")throw Error("This approved migration is production-only.");
 let connection;
 for(let attempt=1;attempt<=3;attempt++){
  try{connection=await mysql.createConnection(config());break;}
  catch(error){
   const transient=["ECONNREFUSED","ETIMEDOUT","ECONNRESET","EAI_AGAIN","PROTOCOL_CONNECTION_LOST","EHOSTUNREACH","ENETUNREACH"].includes(error.code)||Array.isArray(error.errors)&&error.errors.length>0&&error.errors.every(e=>["ECONNREFUSED","ETIMEDOUT","ECONNRESET","EHOSTUNREACH","ENETUNREACH"].includes(e.code));
   console.error("Migration connection attempt",attempt,error.code||error.name||"ERROR");
   if(!transient||attempt===3)throw error;
   await new Promise(resolve=>setTimeout(resolve,3000*attempt));
  }
 }let held=false;
 try {
  const [[identity]]=await connection.query("SELECT DATABASE() AS selected");
  const expected=process.env.CHALIN03_EXPECTED_DATABASE||process.env.DB_NAME||process.env.MYSQLDATABASE;
  if(!expected||identity.selected!==expected)throw Error("Production database identity mismatch.");
  const [[row]]=await connection.query("SELECT GET_LOCK(?,30) acquired",[LOCK]);
  if(Number(row?.acquired)!==1)throw Error("Finance migration lock unavailable");
  held=true;
  async function column(table,name){
   const [rows]=await connection.query("SELECT COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?",[table,name]);
   return rows[0];
  }
  const changes=[];
  for(const [table,name,definition] of additions)if(!await column(table,name))changes.push(["add",table,name,definition]);
  for(const [table,name,definition] of enums){
   const row=await column(table,name);
   if(!row)throw Error("Missing expected finance frequency column "+table+"."+name);
   const actualDefinition=row.IS_NULLABLE==="NO"&&row.COLUMN_DEFAULT==="monthly"?"NOT NULL DEFAULT 'monthly'":row.IS_NULLABLE==="YES"&&row.COLUMN_DEFAULT==null?"NULL DEFAULT NULL":null;
   if(actualDefinition!==definition)throw Error("Unexpected frequency nullability/default "+table+"."+name+"; review required.");
   if(String(row.COLUMN_TYPE)==="enum('weekly','fortnightly','monthly','custom','manual')")continue;
   if(String(row.COLUMN_TYPE)!=="enum('weekly','fortnightly','monthly','custom')")throw Error("Unexpected frequency column "+table+"."+name);
   changes.push(["modify",table,name,"ENUM('weekly','fortnightly','monthly','custom','manual') "+definition]);
  }
  if(changes.length && (!["true","1","yes"].includes(String(process.env.CHALIN03_SIGNED_BACKUP_CONFIRMED||"").toLowerCase())||!/^[a-fA-F0-9]{64}$/.test(String(process.env.MIGRATION_BACKUP_SHA256||"").trim())))throw Error("Verified production backup confirmation required for Finance GPS/manual schedule migration.");
  for(const [op,table,name,definition] of changes){
   await connection.query("ALTER TABLE "+table+" "+(op==="add"?"ADD COLUMN":"MODIFY COLUMN")+" "+name+" "+definition);
  }
  for(const [table,name] of [...additions,...enums])if(!await column(table,name))throw Error("Migration verification failed for "+table+"."+name);
  await connection.query("INSERT INTO schema_migrations (migration_name,description) VALUES (?,?) ON DUPLICATE KEY UPDATE description=VALUES(description)",["20261203_finance_gps_manual_schedule","Add optional digital address snapshots and explicitly approved manual schedule evidence; preserve all existing records."]);
  console.log("Finance GPS and manual schedule schema verified");
 }finally{if(held)await connection.query("SELECT RELEASE_LOCK(?)",[LOCK]).catch(()=>{});await connection.end();}
}
if(require.main===module)migrate().catch(error=>{console.error("Finance GPS/manual migration failed:",error.code||"ERROR",error.message||"No additional error message");process.exitCode=1;});
module.exports={migrate};
