"use strict";
const {cents,money,allocate,datePart}=require("./sparePartsFinancialAuditMath");
function buildScopedFinance({receipts,allLines,eligibleLines,allocations,payments,from,to,expenses,margin,refunds}){
 const period=d=>(!from||d>=from)&&(!to||d<=to);
 const included=new Set(eligibleLines.map(l=>l.source_line));
 const lineGroups=new Map(),receiptMap=new Map(),allocationMap=new Map();
 for(const l of allLines){const g=lineGroups.get(l.sale_id)||{all:0,included:0};g.all+=cents(l.receipt_amount);if(included.has(l.source_line))g.included+=cents(l.receipt_amount);lineGroups.set(l.sale_id,g);}
 for(const r of receipts)if(r.active)receiptMap.set(r.sale_id,r);
 for(const a of allocations){const g=allocationMap.get(Number(a.sale_id))||[];g.push(a);allocationMap.set(Number(a.sale_id),g);}
 const result={initial_exact:0,initial_mixed:0,initial_reconstructed:0,debt_exact:0,debt_mixed:0,unclassified_initial:0,unclassified_debt:0,current_balance_exact:0,current_balance_mixed:0,unclassified_balance:0,new_credit_estimate:0,initial_evidence_exceptions:0};
 const channels=new Map(),daily=new Map(),paymentRows=[];
 function portion(id,amount){
   const r=receiptMap.get(Number(id)),g=lineGroups.get(Number(id)),n=cents(amount);
   if(!r||!g||g.all<=0||g.all!==cents(r.total)||g.included<0||g.included>g.all)return {kind:"unclassified",n:0,unclassified:n};
   if(g.included===g.all)return {kind:"exact",n,unclassified:0};
   if(g.included===0)return {kind:"excluded",n:0,unclassified:0};
   return {kind:"mixed",n:allocate(n,[g.included,g.all-g.included])[0],unclassified:0};
 }
 function record(kind,date,method,part,source,reference){
   if(part.kind==="unclassified"){result[kind==="initial"?"unclassified_initial":"unclassified_debt"]+=part.unclassified;return;}
   if(part.kind==="excluded"||!part.n)return;
   const key=kind==="initial"&&source==="reconstructed"?"initial_reconstructed":kind+"_"+part.kind;
   result[key]+=part.n;
   const channel=String(method||"unknown").toLowerCase(),c=channels.get(channel)||{method:channel,initial:0,debt:0};
   c[kind]+=part.n;channels.set(channel,c);
   const d=daily.get(date)||{date,initial:0,debt:0};d[kind]+=part.n;daily.set(date,d);
   paymentRows.push({date,receipt:reference||"",kind,method:channel,basis:source==="reconstructed"?"Reconstructed initial tender; "+part.kind:part.kind==="mixed"?"Mixed receipt pro-rata":"Included-only receipt",amount:part.n/100});
 }
 let allSales=0,selectedSales=0;
 for(const l of allLines)if(period(l.date)){allSales+=cents(l.net);if(included.has(l.source_line))selectedSales+=cents(l.net);}
 for(const r of receiptMap.values()){
   if(!period(r.date))continue;
   const a=allocationMap.get(r.sale_id)||[],recorded=a.reduce((s,x)=>s+cents(x.amount),0),initial=cents(r.initial_paid_reconstructed);
   // Preserved tender is primary; do not invent a missing channel or count lifetime paid again.
   if(recorded>cents(r.total)||recorded>cents(r.paid_lifetime)||recorded+cents(r.debt_payments_lifetime)>cents(r.paid_lifetime)||a.some(x=>cents(x.amount)<0)){
     result.initial_evidence_exceptions++;result.unclassified_initial+=recorded;
   }else{
     for(const x of a)record("initial",r.date,x.payment,portion(r.sale_id,x.amount),"recorded",r.receipt);
     if(initial>recorded){record("initial",r.date,"unknown",portion(r.sale_id,(initial-recorded)/100),"reconstructed",r.receipt);result.initial_evidence_exceptions++;}
     if(recorded>initial)result.initial_evidence_exceptions++;
     const credit=portion(r.sale_id,Math.max(0,cents(r.total)-Math.max(initial,recorded))/100);
     result.new_credit_estimate+=credit.n;
   }
   const balance=portion(r.sale_id,r.balance_lifetime);
   if(balance.kind==="unclassified")result.unclassified_balance+=balance.unclassified;
   else if(balance.kind!=="excluded")result["current_balance_"+balance.kind]+=balance.n;
 }
 for(const p of payments){record("debt",datePart(p.paid_at),p.payment_method,portion(p.sale_id,p.amount),"recorded",p.receipt_number);}
 const initial=result.initial_exact+result.initial_mixed+result.initial_reconstructed,debt=result.debt_exact+result.debt_mixed,expense=cents(expenses),ratio=allSales>0?Math.max(0,Math.min(1,selectedSales/allSales)):null,share=ratio===null?null:Math.round(expense*ratio);
 const totals=Object.fromEntries(Object.entries(result).map(([k,v])=>[k,k==="initial_evidence_exceptions"?v:v/100]));
 Object.assign(totals,{initial_collections:initial/100,debt_collections:debt/100,total_collections:(initial+debt)/100,collections_less_refunds:money((initial+debt)/100-refunds),current_outstanding:(result.current_balance_exact+result.current_balance_mixed)/100,store_expenses:expense/100,expense_share_rate:ratio===null?null:money(ratio*100),estimated_expenses:share===null?null:share/100,estimated_net_profit:share===null?null:money(margin-share/100)});
 const convert=(rows)=>[...rows.values()].map(x=>({...x,initial:x.initial/100,debt:x.debt/100,total:(x.initial+x.debt)/100}));
 return {totals,expense_share_ratio:ratio,channels:convert(channels),daily_collections:convert(daily).sort((a,b)=>b.date.localeCompare(a.date)),payment_rows:paymentRows};
}
module.exports={buildScopedFinance};
