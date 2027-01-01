import {useEffect,useState} from "react";
import axiosClient from "../api/axiosClient";
const endpoint="/reports/product-scope";
const money=v=>v==null?"Not available":"GHS "+Number(v||0).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
function Metrics({title,items}){return <section className="ps-metrics"><h3>{title}</h3><div className="ps-grid">{items.map(([k,v,n])=><article key={k}><small>{k}</small><strong>{v}</strong>{n&&<small>{n}</small>}</article>)}</div></section>;}
function FinanceTable({title,rows,field}){return <details className="ps-detail"><summary>{title}</summary><div className="ps-scroll"><table><thead><tr><th>{field==="method"?"Method":"Date"}</th><th>At sale</th><th>Debt paid</th><th>Total</th></tr></thead><tbody>{rows.map(r=><tr key={r[field]}><td>{r[field]}</td><td>{money(r.initial)}</td><td>{money(r.debt)}</td><td>{money(r.total)}</td></tr>)}</tbody></table>{!rows.length&&<p>No recorded collections.</p>}</div></details>;}
export default function ProductScopeReport({branchKey,from="",to="",enabled,refreshKey}){
 const [data,setData]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(true);
 useEffect(()=>{
 if(!enabled)return;let active=true;const controller=new AbortController();setBusy(true);setError("");setData(null);
 const timer=setTimeout(()=>axiosClient.get(endpoint,{params:{from,to,exclude_engines_motorbikes:"1"},signal:controller.signal}).then(r=>{if(!active)return;if(String(r.data.from||"")!==from||String(r.data.to||"")!==to||!r.data.excluded)throw Error("Report period or scope does not match the selected filters.");setData(r.data);}).catch(e=>{if(active)setError(e.response?.data?.message||e.message||"Scoped report unavailable.");}).finally(()=>{if(active)setBusy(false);}),200);
 return()=>{active=false;clearTimeout(timer);controller.abort();};
 },[enabled,branchKey,from,to,refreshKey]);
 async function download(format){if(!data||busy)return;setError("");try{const r=await axiosClient.get(endpoint+"/export",{params:{from,to,exclude_engines_motorbikes:"1",format},responseType:"blob"});const url=URL.createObjectURL(r.data);const a=document.createElement("a");a.href=url;a.download="product-scope-"+(from||"earliest")+"-to-"+(to||"latest")+"."+format;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch{setError("Could not download scoped report.");}}
 if(!enabled)return null;
 return <section style={{border:"1px solid #8296a5",borderRadius:14,padding:16,margin:"12px 0"}}>
 <style>{`.ps-metrics{margin:20px 0}.ps-metrics h3{margin:0 0 10px}.ps-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:9px}.ps-grid article{border:1px solid #8296a577;border-radius:10px;padding:12px;display:grid;gap:6px;min-width:0}.ps-grid article strong{font-size:clamp(1rem,2.4vw,1.4rem);overflow-wrap:anywhere}.ps-grid small{line-height:1.35}.ps-detail{margin:14px 0;border:1px solid #8296a577;padding:12px;border-radius:10px}.ps-detail summary{font-weight:700;cursor:pointer}.ps-scroll{overflow-x:auto;max-width:100%}.ps-scroll table{width:100%;border-collapse:collapse;font-size:.85rem}.ps-scroll td,.ps-scroll th{padding:9px;text-align:left;border-bottom:1px solid #8296a544;white-space:nowrap}@media(max-width:600px){.ps-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ps-grid article{padding:9px}.ps-grid small{font-size:.74rem}}`}</style><h2>Spare parts financial analysis</h2><small>Excavator Type: Engine, and motorbikes excluded</small>
 {enabled&&<><p>Reporting period: {from||"Earliest"} to {to||"Latest"}.</p>{busy&&<p>Loading scoped product report…</p>}{error&&<p role="alert">{error}</p>}{data&&!busy&&<>
 <Metrics title="Financial overview" items={[
 ["Net sales before tax",money(data.totals.pretax),"After discounts, before refunds"],
 ["Money received",money(data.totals.total_collections),"At-sale money plus dated debt payments"],
 ["Gross profit after refunds",money(data.totals.indicative_margin_after_refunds),"Indicative, using historical item costs"],
 ["Estimated net profit",money(data.totals.estimated_net_profit),"After allocated store expenses"],
 ["Money received less refunds",money(data.totals.collections_less_refunds),"Not a cash balance"],
 ["Money after business-funded expenses",money(data.totals.net_collections_after_system_expenses),"Estimated scoped cash movement"],
 ["After supplier payments (scenario)",money(data.totals.net_after_recorded_supplier_payments),"Assumes all scoped supplier payments use business funds"],
 ["Current outstanding debt",money(data.totals.current_outstanding),"On receipts created in selected period"]]} />
 <Metrics title="Collections and debt" items={[
 ["Collected at sale",money(data.totals.initial_collections)],
 ["Debt paid in period",money(data.totals.debt_collections),"Includes payments on earlier sales"],
 ["New credit sales estimate",money(data.totals.new_credit_estimate)],
 ["Debt paid: included-only receipts",money(data.totals.debt_exact)],
 ["Debt paid: mixed receipt estimate",money(data.totals.debt_mixed)],
 ["Initial tender: included-only",money(data.totals.initial_exact)],
 ["Initial tender: mixed estimate",money(data.totals.initial_mixed)],
 ["Reconstructed initial tender",money(data.totals.initial_reconstructed),"No preserved channel evidence"],
 ["Unclassified debt payments",money(data.totals.unclassified_debt),"Not included in scoped collections"],
 ["Unclassified initial collections",money(data.totals.unclassified_initial)],
 ["Unclassified current balance",money(data.totals.unclassified_balance)]]}/>
 <Metrics title="Profit and operating expenses" items={[
 ["Gross profit before refunds",money(data.totals.margin_before_returns)],
 ["Historical item cost",money(data.totals.historical_cost)],
 ["Gross margin before refunds",data.totals.margin_rate+"%"],
 ["Financial refunds",money(data.totals.refunds)],
 ["Estimated cost recovered",money(data.totals.recovered_cost)],
 ["Total active store expenses",money(data.totals.store_expenses),"Whole store; not only spare parts"],
 ["Allocated expense estimate",money(data.totals.estimated_expenses)],
 ["Expense allocation share",data.totals.expense_share_rate==null?"Not available":data.totals.expense_share_rate+"%","Share of pretax sales"]]} />
 <Metrics title="Purchases and business money" items={[
 ["New stock purchases",money(data.totals.purchase_value),"Invoice dates; not an extra profit deduction"],
 ["Supplier payments in period",money(data.totals.purchase_paid),"Actual paid dates, including older invoices"],
 ["Supplier payments: included-only",money(data.totals.purchase_paid_exact)],
 ["Supplier payments: mixed estimate",money(data.totals.purchase_paid_mixed)],
 ["Supplier balance on period purchases",money(data.totals.purchase_current_payable)],
 ["Unclassified supplier payments",money(data.totals.purchase_unclassified_paid)],
 ["Unclassified purchase value",money(data.totals.purchase_unclassified_value)],
 ["Unclassified supplier balance",money(data.totals.purchase_unclassified_payable)],
 ["Business-funded expenses (whole store)",money(data.totals.expense_system)],
 ["Today's receipts used (whole store)",money(data.totals.expense_today_receipts)],
 ["Owner-funded expenses (whole store)",money(data.totals.expense_external)],
 ["Unpaid expenses (whole store)",money(data.totals.expense_unpaid)],
 ["Unknown expense funding",money(data.totals.expense_unknown)],
 ["Estimated scoped business-funded expenses",money(data.totals.estimated_system_expenses)],
 ["Supplier payments without funding evidence",money(data.totals.purchase_funding_unknown)]]}/>
 <p>Stock purchases affect inventory, not profit until sold. Supplier payments have no recorded funding source; the after-purchase money figure is a scenario, not a verified cash balance. Expenses funded by the owner or still unpaid reduce profit, but not recorded business funds.</p>
 <Metrics title="Sales and inventory" items={[
 ["Receipts containing included items",data.totals.receipts],["Units sold",data.totals.quantity],
 ["Sales before discounts",money(data.totals.gross)],["Discounts",money(data.totals.discount)],
 ["Allocated tax",money(data.totals.tax)],["Invoice sales including tax",money(data.totals.invoice)],
 ["Current low stock",data.totals.low_stock_count],["Excluded sale lines",data.totals.omitted_sale_lines]]}/>
 {data.totals.missing_cost_lines>0&&<p role="alert">Historical cost missing or zero on {data.totals.missing_cost_lines} included line(s). Gross profit is incomplete; estimated net profit is withheld until cost evidence is reconciled.</p>}
 <details className="ps-detail"><summary>Calculation basis and data quality</summary><p>Receipts containing only included products use the recorded payment amount. Mixed receipts use the included share of invoice value; this is an estimate, not evidence of product-specific payments. Legacy initial tender can be reconstructed from lifetime paid less recorded debt repayments and is reported separately. General store expenses are allocated by the included share of pretax sales; no estimate is shown if the store has no positive sales. Refund-adjusted profit is indicative because refunded tax and recovered costs may require reconciliation.</p><p>{data.totals.initial_evidence_exceptions} initial-payment evidence exceptions; {data.totals.source_exceptions} source reconciliation exceptions; {data.totals.omitted_returns} excluded returns.</p></details>
 <FinanceTable title="Collections by payment method" rows={data.finance?.channels||[]} field="method"/>
 <FinanceTable title="Daily collections and debt payments" rows={data.finance?.daily_collections||[]} field="date"/>
 <details open><summary>Daily sales and gross margin</summary>{(data.daily||[]).map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.net)} sales · {money(p.profit)} margin</p>)}</details>
 <details open><summary>Top included products (up to 100)</summary>{data.products.map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.net)} sales · {money(p.profit)} margin</p>)}</details>
 <details><summary>Return and refund history</summary>{(data.return_summary||[]).map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.refund_amount)} refunds</p>)}</details>
 <details><summary>Included low-stock products (up to 100)</summary>{data.low_stock.map(p=><p key={p.id}>{p.name} · {p.quantity} remaining</p>)}</details>
 <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:12}}>{["pdf","xlsx","docx"].map((f,i)=><button type="button" key={f} disabled={busy} onClick={()=>download(f)}>{["PDF","Excel","Word"][i]}</button>)}</div></>}</>}
 </section>;
}
