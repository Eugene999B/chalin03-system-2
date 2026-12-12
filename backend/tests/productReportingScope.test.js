"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {isEngineOrMotorbike,excludeEnginesMotorbikes}=require("../services/productReportingScope");
test("only exact Excavator Type Engine excludes engines; ordinary engine parts remain",()=>{
 assert.equal(isEngineOrMotorbike({name:"Engine Oil",category:"Engine",size:"CAT 320"}),false);
 assert.equal(isEngineOrMotorbike({name:"Engine",category:"ENGINE"}),false);
 assert.equal(isEngineOrMotorbike({name:"Complete assembly",size:" EnGiNe "}),true);
 assert.equal(isEngineOrMotorbike({size:"Engine parts"}),false);
 assert.equal(isEngineOrMotorbike({name:"Motor-bike"}),true);
 assert.equal(isEngineOrMotorbike({product_type:"Motor Bike"}),true);
 assert.equal(isEngineOrMotorbike({name:"Hydraulic filter",category:"Spare Parts"}),false);
 assert.equal(excludeEnginesMotorbikes("1"),true);
 assert.equal(excludeEnginesMotorbikes("false"),false);
});
