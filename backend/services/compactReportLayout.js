"use strict";
// Print widths are semantic: identifiers and quantities use less space;
// names and narrative receive room to remain readable at ordinary font sizes.
function columnWeight(label){
 const s=String(label||"").toLowerCase();
 if(/^(id|store id|branch id|product id|sale id|#|no\.?|number)$/.test(s))return .53;
 if(/^(qty|quantity|count|items|units|size|status|low stock level|physical count|system @ start|difference|opening quantity|net quantity change)$/.test(s))return .85;
 if(/description|explanation|recommend|notes?|reason|evidence|action/.test(s))return 2.7;
 if(/product name|item name|^item$|^product$|customer name|^customer$/.test(s))return 2.45;
 if(/barcode/.test(s))return 1.55;
 if(/reference|receipt|date|time/.test(s))return 1.35;
 if(/category/.test(s))return 1.25;
 return 1;
}
function compactWidth(label){
 if(/^(product name|item name|item|product)$/i.test(String(label)))return 39;
 const w=columnWeight(label);
 return w<.7?7:w<1?10:w>2?Math.round(w*12):w>1?Math.round(w*12):13;
}
function bandIndexes(headers,max=12){
 if(headers.length<=max)return [headers.map((_,i)=>i)];
 const name=headers.findIndex(h=>/^(?:product name|item|product|receipt number|receipt|customer name|customer)$/i.test(String(h)));
 const fixed=[0,...(name>0?[name]:headers.length>1?[1]:[])];
 const rest=headers.map((_,i)=>i).filter(i=>!fixed.includes(i));
 return Array.from({length:Math.ceil(rest.length/(max-fixed.length))},(_,i)=>[...fixed,...rest.slice(i*(max-fixed.length),(i+1)*(max-fixed.length))]);
}
// Counts and valuations are computed from displayed, evidenced rows only.
// Unit prices and low-stock thresholds are not additive financial totals.
function inventoryMetrics(sheet){
 if(!sheet)return [];
 const at=label=>sheet.headers.findIndex(h=>String(h).toLowerCase()===label.toLowerCase());
 const qty=at("Quantity"),cost=at("Cost Price"),retail=at("Selling Price"),status=at("Status");
 if(qty<0)return [];
 const sum=kind=>sheet.rows.reduce((acc,row)=>{
  const q=row[qty],v=row[kind];
  if(typeof q==="number"&&Number.isFinite(q)&&typeof v==="number"&&Number.isFinite(v)){acc.value+=q*v;acc.count++;}
  else acc.missing++;
  return acc;
 },{value:0,count:0,missing:0});
 const c=sum(cost),r=sum(retail);
 const units=sheet.rows.reduce((n,row)=>n+(typeof row[qty]==="number"?row[qty]:0),0);
 const metrics=[["Product records",sheet.rows.length],["Stock units",units],["Zero stock items",sheet.rows.filter(row=>row[qty]===0).length]];
 if(status>=0)metrics.push(["Active products",sheet.rows.filter(row=>String(row[status]).toLowerCase()==="active").length]);
 if(cost>=0)metrics.push(["Stock at cost (GHS)",c.count?c.value:"Not evidenced"],["Cost valuation incomplete — items",c.missing]);
 if(retail>=0)metrics.push(["Stock at selling price (GHS)",r.count?r.value:"Not evidenced"],["Selling valuation incomplete — items",r.missing]);
 return metrics;
}
module.exports={columnWeight,compactWidth,bandIndexes,inventoryMetrics};
