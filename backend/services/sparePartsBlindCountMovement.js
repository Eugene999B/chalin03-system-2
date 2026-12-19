"use strict";
// Recorded net stock changes after a physical entry was explicitly saved.
// Never infer a historical baseline or mutate the original physical evidence.
function quantity(value){
 if(value===null||value===undefined||value==="")return null;
 const number=Number(value);return Number.isSafeInteger(number)?number:null;
}
function projectCount(raw,savedSystem,currentSystem){
 const entered=quantity(raw),baseline=quantity(savedSystem),current=quantity(currentSystem);
 const tracked=entered!==null&&baseline!==null&&current!==null;
 const movement=tracked?current-baseline:null;
 const adjusted=tracked?entered+movement:entered;
 return {entered,tracked,movement,adjusted,negative:tracked&&adjusted<0};
}
module.exports={projectCount};
