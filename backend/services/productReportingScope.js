"use strict";
// Applies to product name OR product category/type. This deliberately matches
// any name containing engine, as requested, including engine-related parts.
const OMIT=/engine|motor[\s_-]*bike/i;
function excludeEnginesMotorbikes(value){return value===true||value==="1"||value==="true";}
function isEngineOrMotorbike(product={}){
 return [product.name,product.category,product.product_type,product.product_name].some(value=>OMIT.test(String(value||"")));
}
module.exports={excludeEnginesMotorbikes,isEngineOrMotorbike};
