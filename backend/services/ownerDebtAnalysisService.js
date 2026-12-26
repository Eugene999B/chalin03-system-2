"use strict";
const money=n=>Math.round((Number(n||0)+Number.EPSILON)*100)/100;
const date=v=>v instanceof Date?v.toISOString():String(v||"");
const day=v=>date(v).slice(0,10);
function group(rows,key){const map=new Map();for(const r of rows){const label=key(r)||"Not recorded";const a=map.get(label)||{label,count:0,amount:0};a.count++;a.amount=money(a.amount+r.amount);map.set(label,a);}return [...map.values()].sort((a,b)=>b.amount-a.amount||a.label.localeCompare(b.label));}
function buildOwnerDebtAnalysis({selected,totals,debts,payments,openDebts,today}){
 const rows=selected.map(s=>{const t=totals.find(x=>Number(x.customer_id)===s.id)||{};return {...s,current_balance:money(t.balance),all_time_owed:money(t.owed),all_time_paid:money(t.paid),period_debt:0,period_payments:0,receipt_count:Number(t.receipt_count||0),open_receipts:Number(t.open_receipts||0),overdue_count:Number(t.overdue_count||0),overdue_balance:money(t.overdue_balance),undated_balance:money(t.undated_balance),next_due_date:day(t.next_due_date),reconciliation_difference:money(t.reconciliation_difference),payment_allocations:0};});
 const byId=new Map(rows.map(r=>[r.id,r]));
 function debt(d){return {...d,site:byId.get(Number(d.customer_id))?.name||"Unknown site",created_at:date(d.created_at),due_date:day(d.due_date),amount_owed:money(d.amount_owed),amount_paid:money(d.amount_paid),balance:money(d.balance)};}
 const detail=debts.map(debt),open=openDebts.map(debt);
 for(const d of detail){const r=byId.get(Number(d.customer_id));r.period_debt=money(r.period_debt+d.amount_owed);}
 const history=payments.map(p=>{const notes=String(p.notes||"");const ref=notes.match(/\bDEBT-\d+-\d{14}-[A-F0-9]{6}\b/i)?.[0]||"";const name=p.received_by||p.recorder_username||(p.recorder_id?"User #"+p.recorder_id:"Not recorded");return {...p,site:byId.get(Number(p.customer_id))?.name||"Unknown site",paid_at:date(p.paid_at),amount:money(p.amount),received_by:name,reference:ref,notes:notes.replace(/^\[DebtDesk:[^\]]+\]\s*(?:—\s*)?/,"").replace(ref,"").replace(/^\s*—\s*/,"").trim()};});
 for(const p of history){const r=byId.get(Number(p.customer_id));r.period_payments=money(r.period_payments+p.amount);r.payment_allocations++;}
 const agingLabels=["Not yet due","1–30 days overdue","31–60 days overdue","61–90 days overdue","Over 90 days overdue","No due date"];
 const aging=agingLabels.map(label=>({label,count:0,amount:0}));
 for(const d of open){const days=d.due_date?Math.floor((Date.parse(today)-Date.parse(d.due_date))/86400000):NaN;const i=!Number.isFinite(days)?5:days<=0?0:days<=30?1:days<=60?2:days<=90?3:4;aging[i].count++;aging[i].amount=money(aging[i].amount+d.balance);}
 const sums=Object.fromEntries(["current_balance","all_time_owed","all_time_paid","period_debt","period_payments","receipt_count","open_receipts","overdue_count","overdue_balance","undated_balance","reconciliation_difference","payment_allocations"].map(k=>[k,money(rows.reduce((n,r)=>n+r[k],0))]));
 return {rows,debts:detail,payments:history,open_debts:open,totals:sums,aging,by_date:group(history,p=>day(p.paid_at)).sort((a,b)=>b.label.localeCompare(a.label)),by_recorder:group(history,p=>p.received_by+(p.recorder_id?" (#"+p.recorder_id+")":"")),by_method:group(history,p=>p.payment_method)};
}
module.exports={buildOwnerDebtAnalysis,money};
