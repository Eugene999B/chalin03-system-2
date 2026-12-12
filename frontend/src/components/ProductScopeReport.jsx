import {useEffect,useState} from "react";
import axiosClient from "../api/axiosClient";
const endpoint="/reports/product-scope";
const money=v=>"GHS "+Number(v||0).toLocaleString("en-GH",{minimumFractionDigits:2,maximumFractionDigits:2});
export default function ProductScopeReport({branchKey,from="",to="",enabled,refreshKey}){
 const [data,setData]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 useEffect(()=>{
 if(!enabled)return;let active=true;setBusy(true);setError("");setData(null);
 axiosClient.get(endpoint,{params:{from,to,exclude_engines_motorbikes:"1"}}).then(r=>{if(active)setData(r.data);}).catch(e=>{if(active)setError(e.response?.data?.message||"Scoped report unavailable.");}).finally(()=>{if(active)setBusy(false);});
 return()=>{active=false;};
 },[enabled,branchKey,from,to,refreshKey]);
 async function download(format){setError("");try{const r=await axiosClient.get(endpoint+"/export",{params:{from,to,exclude_engines_motorbikes:"1",format},responseType:"blob"});const url=URL.createObjectURL(r.data);const a=document.createElement("a");a.href=url;a.download="product-scope-analysis."+format;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch{setError("Could not download scoped report.");}}
 if(!enabled)return null;
 return <section style={{border:"1px solid #8296a5",borderRadius:14,padding:16,margin:"12px 0"}}>
 <h2>Spare parts performance</h2><small>Engines and motorbikes excluded</small>
 {enabled&&<><p>Reporting period: {from||"Earliest"} to {to||"Latest"}.</p>{busy&&<p>Loading scoped product report…</p>}{error&&<p role="alert">{error}</p>}{data&&<>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10}}>{[["Receipts containing included products",data.totals.receipts],["Units sold",data.totals.quantity],["Sales before discount",money(data.totals.gross)],["Discounts",money(data.totals.discount)],["Sales before tax",money(data.totals.pretax)],["Invoice sales including tax",money(data.totals.invoice)],["Allocated tax",money(data.totals.tax)],["Historical cost",money(data.totals.historical_cost)],["Gross margin rate",data.totals.margin_rate+"%"],["Margin before returns",money(data.totals.margin_before_returns)],["Financial refunds",money(data.totals.refunds)],["Indicative margin after refunds",money(data.totals.indicative_margin_after_refunds)],["Current low stock",data.totals.low_stock_count],["Omitted sale lines",data.totals.omitted_sale_lines]].map(([k,v])=><div key={k} style={{border:"1px solid #8296a5",padding:12,borderRadius:10}}><small>{k}</small><h3 style={{margin:"6px 0"}}>{v}</h3></div>)}</div>
 {data.totals.missing_cost_lines>0&&<p role="alert">Historical cost is missing or zero on {data.totals.missing_cost_lines} included sale line(s). Margin figures may be overstated; verify cost records.</p>}<p>Only included product lines are counted. Store-wide cash, debt collections and expenses cannot be reliably assigned to individual products; margin is not whole-store net profit.</p><p>Includes historical item names and current product categories. {data.totals.omitted_returns} returns omitted; {data.totals.source_exceptions} source reconciliation exceptions across all source receipts.</p>
 <details open><summary>Daily sales and gross margin</summary>{(data.daily||[]).map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.net)} sales · {money(p.profit)} margin</p>)}</details>
 <details open><summary>Top included products (up to 100)</summary>{data.products.map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.net)} sales · {money(p.profit)} margin</p>)}</details>
 <details><summary>Return and refund history</summary>{(data.return_summary||[]).map(p=><p key={p.name}>{p.name} · {p.qty} units · {money(p.refund_amount)} refunds</p>)}</details>
 <details><summary>Included low-stock products (up to 100)</summary>{data.low_stock.map(p=><p key={p.id}>{p.name} · {p.quantity} remaining</p>)}</details>
 <div style={{display:"flex",flexWrap:"wrap",gap:8,marginTop:12}}>{["pdf","xlsx","docx"].map((f,i)=><button type="button" key={f} onClick={()=>download(f)}>{["PDF","Excel","Word"][i]}</button>)}</div></>}</>}
 </section>;
}
