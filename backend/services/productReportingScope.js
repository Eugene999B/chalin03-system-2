"use strict";
// Engine exclusion is based ONLY on the actual Excavator Type (products.size).
// Motorbike exclusion retains the existing motorbike classification.
const MOTORBIKE=/motor[\s_-]*bike/i;
function excludeEnginesMotorbikes(value){return value===true||value==="1"||value==="true";}
function isEngineOrMotorbike(product={}){
 return String(product.size??product.excavator_type??"").trim().toLowerCase()==="engine"||[product.name,product.category,product.product_type,product.product_name,product.size].some(value=>MOTORBIKE.test(String(value||"")));
}
module.exports={excludeEnginesMotorbikes,isEngineOrMotorbike};
