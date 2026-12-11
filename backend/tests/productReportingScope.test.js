"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {isEngineOrMotorbike,excludeEnginesMotorbikes}=require("../services/productReportingScope");
test("report product exclusions match name and category regardless of case",()=>{
 assert.equal(isEngineOrMotorbike({name:"Engine Oil"}),true);
 assert.equal(isEngineOrMotorbike({name:"Honda",category:"ENGINE"}),true);
 assert.equal(isEngineOrMotorbike({name:"Motor-bike"}),true);
 assert.equal(isEngineOrMotorbike({product_type:"Motor Bike"}),true);
 assert.equal(isEngineOrMotorbike({name:"Hydraulic filter",category:"Spare Parts"}),false);
 assert.equal(excludeEnginesMotorbikes("1"),true);
 assert.equal(excludeEnginesMotorbikes("false"),false);
});
