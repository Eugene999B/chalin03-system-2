"use strict";
const {excludeEnginesMotorbikes,isEngineOrMotorbike}=require("./productReportingScope");
const {money,buildSales,buildReturns,groupRows}=require("./sparePartsFinancialAuditMath");
const validDate=x=>/^\d{4}-\d{2}-\d{2}$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function dates(column,from,to,args){let sql="";if(from){sql+=" AND "+column+">=?";args.push(from);}if(to){sql+=" AND "+column+"<DATE_ADD(?,INTERVAL 1 DAY)";args.push(to);}return sql;}
const sum=(rows,key)=>money(rows.reduce((n,r)=>n+Number(r[key]||0),0));
async function loadProductScope({database,branchId,query={}}){
 const branch=Number(branchId),from=String(query.from||""),to=String(query.to||"");
 if(!Number.isSafeInteger(branch)||branch<1||(from&&!validDate(from))||(to&&!validDate(to))||(from&&to&&from>to))throw Object.assign(Error("Choose a store and valid date range."),{statusCode:400});
 const excluded=excludeEnginesMotorbikes(query.exclude_engines_motorbikes);
 const connection=await database.getConnection();
 try{
 await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
 await connection.query("START TRANSACTION READ ONLY");
 const sa=[branch],saleDates=dates("s.created_at",from,to,sa);
 const olderArgs=[];const paymentDates=dates("dp.paid_at",from,to,olderArgs);
 const [raw]=await connection.query(`SELECT s.id sale_id,s.created_at,s.receipt_number,s.customer_name,s.payment_type,s.sale_status,s.is_voided,s.subtotal,s.discount_amount,s.tax_amount,s.total,s.amount_paid,s.balance,COALESCE(dh.paid,0) debt_payments_lifetime,
 si.id source_line,si.product_id,si.product_name,si.quantity,si.unit_price,si.line_total,si.cost_price_at_sale,p.category,p.size,p.name current_name
 FROM sales s LEFT JOIN (SELECT d.branch_id,d.sale_id,SUM(dp.amount) paid FROM debts d JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id GROUP BY d.branch_id,d.sale_id) dh ON dh.branch_id=s.branch_id AND dh.sale_id=s.id LEFT JOIN sale_items si ON si.sale_id=s.id LEFT JOIN products p ON p.id=si.product_id AND p.branch_id=s.branch_id
 WHERE s.branch_id=? AND ((1=1`+saleDates+`) OR EXISTS(SELECT 1 FROM debts d JOIN debt_payments dp ON dp.debt_id=d.id AND dp.branch_id=d.branch_id WHERE d.branch_id=s.branch_id AND d.sale_id=s.id`+paymentDates+`)) ORDER BY s.id,si.id LIMIT 20001`,[...sa,...olderArgs]);
 const ra=[branch];
 const [returns]=await connection.query(`SELECT r.id return_id,r.sale_id,r.product_id,r.quantity,r.return_type,r.refund_amount,r.refund_method,r.returned_at,r.reason,s.receipt_number,s.sale_status,s.is_voided,s.created_at sale_created_at,s.subtotal sale_subtotal,s.discount_amount sale_discount,s.tax_amount sale_tax,
 h.historical_product_name,h.sold_quantity,h.historical_sale_cost,h.historical_sale_gross,p.name product_name,p.category,p.size
 FROM returns r JOIN sales s ON s.id=r.sale_id AND s.branch_id=r.branch_id
 LEFT JOIN (SELECT sale_id,product_id,MAX(product_name) historical_product_name,SUM(quantity) sold_quantity,SUM(quantity*cost_price_at_sale) historical_sale_cost,SUM(line_total) historical_sale_gross FROM sale_items GROUP BY sale_id,product_id) h ON h.sale_id=r.sale_id AND h.product_id=r.product_id
 LEFT JOIN products p ON p.id=r.product_id AND p.branch_id=r.branch_id WHERE r.branch_id=? AND s.sale_status='completed' AND COALESCE(s.is_voided,0)=0`+dates("r.returned_at",from,to,ra)+" ORDER BY r.id LIMIT 20001",ra);
 const [stock]=await connection.query("SELECT id,name,category,size,quantity,low_stock_threshold,cost_price,selling_price FROM products WHERE branch_id=? AND is_active=1 AND quantity<=low_stock_threshold ORDER BY quantity,id LIMIT 20001",[branch]);
 const aa=[branch];
 const [allocations]=await connection.query("SELECT a.sale_id,a.payment_channel payment,SUM(a.amount) amount FROM sale_payment_allocations a JOIN sales s ON s.id=a.sale_id AND s.branch_id=a.branch_id WHERE s.branch_id=? AND s.sale_status='completed' AND COALESCE(s.is_voided,0)=0"+dates("s.created_at",from,to,aa)+" GROUP BY a.sale_id,a.payment_channel LIMIT 20001",aa);
 const pa=[branch];
 const [payments]=await connection.query("SELECT dp.id,dp.paid_at,dp.amount,dp.payment_method,d.sale_id,s.receipt_number FROM debt_payments dp JOIN debts d ON d.id=dp.debt_id AND d.branch_id=dp.branch_id LEFT JOIN sales s ON s.id=d.sale_id AND s.branch_id=d.branch_id WHERE dp.branch_id=? AND (s.id IS NULL OR (s.sale_status='completed' AND COALESCE(s.is_voided,0)=0))"+dates("dp.paid_at",from,to,pa)+" ORDER BY dp.id LIMIT 20001",pa);
 const ea=[branch];
 const [expenses]=await connection.query("SELECT e.id,e.category,e.amount,e.funding_source,e.affects_daily_closing,e.payment_method,e.expense_date FROM expenses e WHERE e.branch_id=? AND COALESCE(e.is_voided,0)=0 AND COALESCE(e.is_reversal,0)=0"+dates("e.expense_date",from,to,ea)+" ORDER BY e.id LIMIT 20001",ea);
 const ia=[branch],invoiceDates=dates("pu.purchase_date",from,to,ia),ppa=[],supplierDates=dates("pp.paid_at",from,to,ppa);
 const [purchaseRows]=await connection.query("SELECT pu.id purchase_id,pu.purchase_date,pu.total_amount,pu.balance,pi.id item_id,pi.line_total,pi.product_name,p.name current_name,p.category,p.size FROM purchases pu LEFT JOIN purchase_items pi ON pi.purchase_id=pu.id LEFT JOIN products p ON p.id=pi.product_id AND p.branch_id=pu.branch_id WHERE pu.branch_id=? AND ((1=1"+invoiceDates+") OR EXISTS(SELECT 1 FROM purchase_payments pp WHERE pp.purchase_id=pu.id AND pp.branch_id=pu.branch_id"+supplierDates+")) ORDER BY pu.id,pi.id LIMIT 20001",[...ia,...ppa]);
 const ppArgs=[branch];
 const [supplierPayments]=await connection.query("SELECT pp.id,pp.purchase_id,pp.amount,pp.paid_at,pp.payment_method,pu.invoice_number FROM purchase_payments pp LEFT JOIN purchases pu ON pu.id=pp.purchase_id AND pu.branch_id=pp.branch_id WHERE pp.branch_id=?"+dates("pp.paid_at",from,to,ppArgs)+" ORDER BY pp.id LIMIT 20001",ppArgs);
 await connection.commit();
 if([raw,returns,stock,allocations,payments,expenses,purchaseRows,supplierPayments].some(r=>r.length>20000))throw Object.assign(Error("Choose a smaller date range; maximum 20,000 source rows."),{statusCode:422});
 // Allocate receipt-wide discount and tax BEFORE applying any product filter.
 const evidence=new Map(raw.map(r=>[Number(r.source_line),r]));
 const re=new Map(returns.map(r=>[Number(r.return_id),r]));
 const source=buildSales(raw),allLines=source.lines.filter(r=>!r.voided&&!r.missing_item);
 const matches=(r)=>!isEngineOrMotorbike(r);
 const unknownLine=r=>!r.product_name&&!r.current_name;
 const eligibleLines=allLines.filter(r=>{const e=evidence.get(r.source_line);return !excluded||e&&!unknownLine(e)&&matches({...e,name:e.current_name});});
 const inPeriod=r=>(!from||r.date>=from)&&(!to||r.date<=to);
 const lines=eligibleLines.filter(inPeriod),periodAllLines=allLines.filter(inPeriod);
 const allReturns=buildReturns(returns).lines;
 const returned=allReturns.filter(r=>{const e=re.get(r.return_id);return !excluded||e&&(e.historical_product_name||e.product_name)&&matches({...e,product_name:e.historical_product_name||e.product_name,name:e.product_name});});
 const lowStock=stock.filter(r=>!excluded||matches(r));
 const refunds=returned.filter(r=>r.return_type==="Financial refund"&&r.refund_amount>0);
 const missingCostLines=lines.filter(r=>{const e=evidence.get(r.source_line);return e?.cost_price_at_sale==null||Number(e.cost_price_at_sale)<=0;}).length;
 const totals={missing_cost_lines:missingCostLines,gross:sum(lines,"gross"),discount:sum(lines,"discount"),margin_rate:sum(lines,"net")>0?money(100*sum(lines,"profit")/sum(lines,"net")):0,receipts:new Set(lines.map(r=>r.sale_id)).size,quantity:sum(lines,"qty"),pretax:sum(lines,"net"),tax:sum(lines,"tax"),invoice:sum(lines,"receipt_amount"),historical_cost:sum(lines,"cost"),margin_before_returns:sum(lines,"profit"),refunds:sum(refunds,"refund_amount"),recovered_cost:sum(refunds,"recovered_stock_cost_estimate"),indicative_margin_after_refunds:money(sum(lines,"profit")-sum(refunds,"refund_amount")+sum(refunds,"recovered_stock_cost_estimate")),low_stock_count:lowStock.length,omitted_sale_lines:periodAllLines.length-lines.length,omitted_returns:allReturns.length-returned.length,source_exceptions:source.exceptions.length};
 const finance=require("./productScopeFinanceMath").buildScopedFinance({receipts:source.receipts,allLines,eligibleLines,allocations,payments,from,to,expenses:sum(expenses,'amount'),margin:totals.indicative_margin_after_refunds,refunds:totals.refunds});
 const outflows=require("./productScopeOutflowMath").buildScopedOutflows({purchaseRows,payments:supplierPayments,expenses,includeProduct:r=>!excluded||matches({...r,name:r.current_name}),from,to,expenseShareRate:finance.expense_share_ratio==null?null:finance.expense_share_ratio*100,collections:finance.totals.total_collections,refunds:totals.refunds});
 Object.assign(totals,finance.totals,outflows.totals);
 if(missingCostLines>0){totals.estimated_net_profit=null;totals.profit_incomplete=true;}
 finance.purchase_evidence=outflows.purchaseEvidence;finance.expense_evidence=outflows.expenseEvidence;
 return {branch,from,to,excluded,totals,finance,products:groupRows(lines,"item",["net","cost","profit"]),daily:groupRows(lines,"date",["net","cost","profit"]).sort((a,b)=>b.name.localeCompare(a.name)),return_summary:groupRows(returned,"item",["refund_amount","recovered_stock_cost_estimate"]),lines,returns:returned,low_stock:lowStock};
 }catch(e){await connection.rollback().catch(()=>{});throw e;}finally{connection.release();}
}

module.exports={loadProductScope};
