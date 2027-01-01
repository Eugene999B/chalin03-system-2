import "../styles/manualInstallmentSchedule.css";

// eslint-disable-next-line react-refresh/only-export-components
export function parseManualSchedule(value){
 try{const rows=typeof value==="string"?JSON.parse(value):value;return Array.isArray(rows)?rows:[];}catch{return [];}
}
const cents=value=>{const v=String(value??"").replaceAll(",","").trim();return /^(?:\d+|\d*\.\d{1,2})$/.test(v)?Math.round(Number(v)*100):0;};
const money=value=>new Intl.NumberFormat("en-GH",{style:"currency",currency:"GHS"}).format(value/100);
export function ManualInstallmentScheduleEditor({offer,onChange,preview,minimumDate=new Date().toISOString().slice(0,10)}){
 const manual=offer.payment_frequency==="manual";
 const rows=parseManualSchedule(offer.manual_schedule);
 const count=Number(offer.installment_count);
 const total=rows.reduce((sum,row)=>sum+cents(row.scheduled_amount),0);
 const balance=cents(offer.selling_price)-cents(offer.deposit)-total;
 function setRows(next,number=next.length){onChange({...offer,installment_count:String(number),manual_schedule:next,first_due_date:next[0]?.due_date||"",non_working_day_rule:"exact"});}
 function switchMode(value){
  if(value==="manual"){ 
   if(manual)return;
   const next=rows.length?rows:preview?.schedule?.length?preview.schedule.map(r=>({due_date:r.due_date,scheduled_amount:String(r.scheduled_amount)})):[{due_date:offer.first_due_date||minimumDate,scheduled_amount:""}];
   onChange({...offer,payment_frequency:"manual",installment_count:String(next.length),manual_schedule:next,first_due_date:next[0]?.due_date||"",non_working_day_rule:"exact"});
  }else if(manual) onChange({...offer,payment_frequency:"monthly",first_due_date:offer.first_due_date||minimumDate});
 }
 function changeCount(value){
  if(value===""){onChange({...offer,installment_count:""});return;}
  const number=Number(value);
  if(!Number.isInteger(number)||number<1||number>520)return;
  setRows(Array.from({length:number},(_,i)=>rows[i]||{due_date:"",scheduled_amount:""}),number);
 }
 function updateRow(index,field,value){setRows(rows.map((row,i)=>i===index?{...row,[field]:value}:row),count);}
 return <section className="manual-installment-editor" aria-label="Payment schedule method">
  <div className="manual-installment-editor__header"><div><h3>Payment schedule</h3><p>Generate regular payments or set each date and amount yourself.</p></div></div>
  <div className="manual-installment-editor__switch"><button type="button" aria-pressed={!manual} onClick={()=>switchMode("automatic")}>Automatic</button><button type="button" aria-pressed={manual} onClick={()=>switchMode("manual")}>Manual</button></div>
  {manual&&<>
   <label className="manual-installment-editor__count">Number of payments<input type="number" min="1" max="520" value={offer.installment_count} onChange={e=>changeCount(e.target.value)}/></label>
   <div className="manual-installment-editor__summary"><div><small>Financed balance</small><strong>{money(cents(offer.selling_price)-cents(offer.deposit))}</strong></div><div><small>Scheduled payments</small><strong>{money(total)}</strong></div><div><small>{balance<0?"Overallocated":"Remaining to allocate"}</small><strong className={balance===0?"is-balanced":"is-unbalanced"}>{money(Math.abs(balance))}</strong></div></div>
   <div className="manual-installment-editor__rows">{rows.map((row,i)=><div className="manual-installment-editor__row" key={i}><span className="manual-installment-editor__number">Payment {i+1}</span><label>Due date<input type="date" min={minimumDate} value={row.due_date||""} onChange={e=>updateRow(i,"due_date",e.target.value)} required/></label><label>Amount (GHS)<input inputMode="decimal" value={row.scheduled_amount??""} onChange={e=>updateRow(i,"scheduled_amount",e.target.value.replace(/[^0-9.,]/g,""))} placeholder="0.00" required/></label></div>)}</div>
   <p role="status">{balance===0&&rows.length&&rows.length===count?"Amount allocated in full. The server will validate every date and payment.":"All payment amounts must add up to the financed balance exactly."}</p>
  </>}
 </section>;
}
