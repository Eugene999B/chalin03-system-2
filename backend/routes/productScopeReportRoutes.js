"use strict";
const express=require("express");
const {pool}=require("../config/db");
const {requireRole}=require("../middleware/roleMiddleware");
const {sendAuditExport}=require("../services/sparePartsAuditExportService");
const {excludeEnginesMotorbikes,isEngineOrMotorbike}=require("../services/productReportingScope");
const {money,buildSales,buildReturns,groupRows}=require("../services/sparePartsFinancialAuditMath");
const router=express.Router();
const col=(key,label,weight=1)=>({key,label,weight});
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function dates(column,from,to,args){let sql="";if(from){sql+=" AND "+column+">=?";args.push(from);}if(to){sql+=" AND "+column+"<DATE_ADD(?,INTERVAL 1 DAY)";args.push(to);}return sql;}
const sum=(rows,key)=>money(rows.reduce((n,r)=>n+Number(r[key]||0),0));
async function load(req){
 const branch=Number(req.user?.branch_id||req.user?.default_branch_id),from=String(req.query.from||""),to=String(req.query.to||"");
 if(!Number.isSafeInteger(branch)||branch<1||(from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw Object.assign(Error("Choose a store and valid date range."),{statusCode:400});
 const excluded=excludeEnginesMotorbikes(req.query.exclude_engines_motorbikes);
 const connection=await pool.getConnection();
 try{
 await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
 await connection.query("START TRANSACTION READ ONLY");
 const sa=[branch];
 const [raw]=await connection.query(`SELECT s.id sale_id,s.created_at,s.receipt_number,s.customer_name,s.payment_type,s.sale_status,s.is_voided,s.subtotal,s.discount_amount,s.tax_amount,s.total,s.amount_paid,s.balance,
 si.id source_line,si.product_id,si.product_name,si.quantity,si.unit_price,si.line_total,si.cost_price_at_sale,p.category,p.name current_name
 FROM sales s LEFT JOIN sale_items si ON si.sale_id=s.id LEFT JOIN products p ON p.id=si.product_id AND p.branch_id=s.branch_id
 WHERE s.branch_id=?`+dates("s.created_at",from,to,sa)+" ORDER BY s.id,si.id LIMIT 20001",sa);
 const ra=[branch];
 const [returns]=await connection.query(`SELECT r.id return_id,r.sale_id,r.product_id,r.quantity,r.return_type,r.refund_amount,r.refund_method,r.returned_at,r.reason,s.receipt_number,s.sale_status,s.is_voided,s.created_at sale_created_at,s.subtotal sale_subtotal,s.discount_amount sale_discount,s.tax_amount sale_tax,
 h.historical_product_name,h.sold_quantity,h.historical_sale_cost,h.historical_sale_gross,p.name product_name,p.category
 FROM returns r JOIN sales s ON s.id=r.sale_id AND s.branch_id=r.branch_id
 LEFT JOIN (SELECT sale_id,product_id,MAX(product_name) historical_product_name,SUM(quantity) sold_quantity,SUM(quantity*cost_price_at_sale) historical_sale_cost,SUM(line_total) historical_sale_gross FROM sale_items GROUP BY sale_id,product_id) h ON h.sale_id=r.sale_id AND h.product_id=r.product_id
 LEFT JOIN products p ON p.id=r.product_id AND p.branch_id=r.branch_id WHERE r.branch_id=? AND s.sale_status='completed' AND COALESCE(s.is_voided,0)=0`+dates("r.returned_at",from,to,ra)+" ORDER BY r.id LIMIT 20001",ra);
 const [stock]=await connection.query("SELECT id,name,category,quantity,low_stock_threshold,cost_price,selling_price FROM products WHERE branch_id=? AND is_active=1 AND quantity<=low_stock_threshold ORDER BY quantity,id LIMIT 20001",[branch]);
 await connection.commit();
 if([raw,returns,stock].some(r=>r.length>20000))throw Object.assign(Error("Choose a smaller date range; maximum 20,000 source rows."),{statusCode:422});
 // Allocate receipt-wide discount and tax BEFORE applying any product filter.
 const evidence=new Map(raw.map(r=>[Number(r.source_line),r]));
 const re=new Map(returns.map(r=>[Number(r.return_id),r]));
 const source=buildSales(raw),allLines=source.lines.filter(r=>!r.voided&&!r.missing_item);
 const matches=(r)=>!isEngineOrMotorbike(r);
 const unknownLine=r=>!r.product_name&&!r.current_name;
 const lines=allLines.filter(r=>{const e=evidence.get(r.source_line);return !excluded||e&&!unknownLine(e)&&matches({...e,name:e.current_name});});
 const allReturns=buildReturns(returns).lines;
 const returned=allReturns.filter(r=>{const e=re.get(r.return_id);return !excluded||e&&(e.historical_product_name||e.product_name)&&matches({...e,product_name:e.historical_product_name||e.product_name,name:e.product_name});});
 const lowStock=stock.filter(r=>!excluded||matches(r));
 const refunds=returned.filter(r=>r.return_type==="Financial refund"&&r.refund_amount>0);
 const totals={gross:sum(lines,"gross"),discount:sum(lines,"discount"),margin_rate:sum(lines,"net")>0?money(100*sum(lines,"profit")/sum(lines,"net")):0,receipts:new Set(lines.map(r=>r.sale_id)).size,quantity:sum(lines,"qty"),pretax:sum(lines,"net"),tax:sum(lines,"tax"),invoice:sum(lines,"receipt_amount"),historical_cost:sum(lines,"cost"),margin_before_returns:sum(lines,"profit"),refunds:sum(refunds,"refund_amount"),recovered_cost:sum(refunds,"recovered_stock_cost_estimate"),indicative_margin_after_refunds:money(sum(lines,"profit")-sum(refunds,"refund_amount")+sum(refunds,"recovered_stock_cost_estimate")),low_stock_count:lowStock.length,omitted_sale_lines:allLines.length-lines.length,omitted_returns:allReturns.length-returned.length,source_exceptions:source.exceptions.length};
 return {branch,from,to,excluded,totals,products:groupRows(lines,"item",["net","cost","profit"]),daily:groupRows(lines,"date",["net","cost","profit"]).sort((a,b)=>b.name.localeCompare(a.name)),return_summary:groupRows(returned,"item",["refund_amount","recovered_stock_cost_estimate"]),lines,returns:returned,low_stock:lowStock};
 }catch(e){await connection.rollback().catch(()=>{});throw e;}finally{connection.release();}
}
const guard=requireRole("admin","manager","auditor");
router.get("/",guard,async(req,res)=>{try{const r=await load(req);res.set("Cache-Control","no-store");res.json({...r,lines:undefined,returns:undefined,products:r.products.slice(0,100),daily:r.daily.slice(0,366),return_summary:r.return_summary.slice(0,100),low_stock:r.low_stock.slice(0,100)});}catch(e){console.warn("Scoped product report",e.code||e.name);res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Could not load scoped product report."});}});
router.get("/export",guard,async(req,res)=>{try{
 const format=String(req.query.format||"xlsx");if(!["xlsx","pdf","word","docx"].includes(format))return res.status(400).json({message:"Invalid format."});
 const r=await load(req);return await sendAuditExport(res,{format:format==="word"?"docx":format,title:"Spare Parts | Product-scoped analysis",description:"Receipt discounts and tax allocated before filtering. Item names at sale and current product classification used. Unclassified lines are omitted when filtering. Refund margin is indicative; no unsupported allocation of store-wide expenses, collections, debt or refunded tax. Current low stock is not historical.",branch:"Store "+r.branch,period:(r.from||"Earliest")+" to "+(r.to||"Latest"),fromDate:r.from,toDate:r.to,generatedBy:req.user.full_name,filename:"product-scope-analysis",metrics:[["Scope",r.excluded?"Exclude engines and motorbikes":"All product lines"],...Object.entries(r.totals)],primarySectionName:"Product performance",columns:[col("name","Product",3),col("qty","Quantity"),col("net","Pretax GHS"),col("cost","Historical cost GHS"),col("profit","Gross margin GHS")],rows:r.products,sections:[{name:"Daily analysis",columns:[col("name","Date"),col("qty","Quantity"),col("net","Pretax GHS"),col("cost","Cost GHS"),col("profit","Margin GHS")],rows:r.daily},{name:"Sale lines",columns:[col("date","Date"),col("receipt","Receipt"),col("item","Item",3),col("qty","Qty"),col("net","Pretax GHS"),col("tax","Tax GHS"),col("cost","Cost GHS"),col("profit","Margin GHS")],rows:r.lines},{name:"Returns",columns:[col("date","Date"),col("receipt","Receipt"),col("item","Product",3),col("qty","Qty"),col("refund_amount","Refund GHS"),col("recovered_stock_cost_estimate","Estimated recovered cost GHS")],rows:r.returns},{name:"Current low stock",columns:[col("name","Product",3),col("category","Category"),col("quantity","Quantity"),col("low_stock_threshold","Threshold")],rows:r.low_stock}]});
 }catch(e){console.warn("Scoped export",e.code||e.name);if(res.headersSent)return res.end();res.status(e.statusCode||500).json({message:e.statusCode?e.message:"Could not export scoped report."});}});
module.exports=router;
