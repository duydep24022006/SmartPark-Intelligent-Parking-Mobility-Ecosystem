import assert from "node:assert/strict";
import test from "node:test";
import {parsePartnerPricing,hasConfirmedPricing} from "../types/partner-pricing.ts";

test("legacy omitted status and known finalized/legacy genuine numeric zero remain valid",()=>{
 for(const status of [undefined,"LEGACY","FINALIZED"]){
  for(const amount of [0,1,10000,Number.MAX_SAFE_INTEGER]){
   const p=parsePartnerPricing(status,amount);assert.equal(p?.fee,amount);assert.equal(p?.pricingStatus,status==="FINALIZED"?"FINALIZED":"LEGACY");assert.equal(hasConfirmedPricing(p),true);
  }
 }
});
test("pending is represented only by explicit null and never payable",()=>{
 const p=parsePartnerPricing("PENDING_CALCULATION",null);assert.deepEqual(p,{pricingStatus:"PENDING_CALCULATION",fee:null});assert.equal(hasConfirmedPricing(p),false);
 for(const fee of [0,1,undefined,"0",{},-1])assert.equal(parsePartnerPricing("PENDING_CALCULATION",fee),null);
});
test("unknown status, missing/null payable amount and malformed numeric values fail closed",()=>{
 for(const status of ["UNKNOWN",null,"",5,{}])assert.equal(parsePartnerPricing(status,0),null);
 for(const status of [undefined,"LEGACY","FINALIZED"]){for(const fee of [null,undefined,"0",-1,NaN,Infinity,1.1,Number.MAX_SAFE_INTEGER+1])assert.equal(parsePartnerPricing(status,fee),null);}
 assert.equal(hasConfirmedPricing(null),false);
});
