import test from "node:test";import assert from "node:assert/strict";
import { CAPABILITY_KEYS, parseLotCapabilities, capabilityMap, validCapabilityUpdate, confirmedCapabilityReceipt } from "../types/lot-capability-state.ts";
const lotId="11000000-0000-4000-8000-000000000001", other="11000000-0000-4000-8000-000000000002";
const snapshot={lotId,lotName:"Synthetic",lotStatus:"ACTIVE",lotType:"HOUSEHOLD",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"LITE",configVersion:7,
 capabilities:CAPABILITY_KEYS.map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:"2026-12-30T00:00:00Z"};
const update={operatingMode:"MANUAL",uiPreset:"LITE",capabilities:capabilityMap(snapshot),reason:"Synthetic reason"};
const scope={lotId,operatorId:"synthetic-owner",role:"OWNER",expectedVersion:7};
test("complete exact-lot canonical configuration recognized",()=>{assert.deepEqual(parseLotCapabilities(snapshot,lotId),snapshot);assert.equal(capabilityMap(snapshot).PHOTO_CAPTURE,false);assert(validCapabilityUpdate(update));});
test("malformed, duplicate, missing or unknown capability, wrong-lot, invalid versions fail closed",()=>{
 for(const v of [null,{},[],{...snapshot,lotId:other},{...snapshot,capabilities:null},{...snapshot,capabilities:[]},{...snapshot,capabilities:snapshot.capabilities.slice(1)},{...snapshot,capabilities:[...snapshot.capabilities.slice(1),snapshot.capabilities[1]]},{...snapshot,capabilities:[...snapshot.capabilities.slice(1),{capability:"__proto__",enabled:true,version:1}]},{...snapshot,capabilities:[...snapshot.capabilities.slice(1),{...snapshot.capabilities[0],enabled:"false"}]},{...snapshot,configVersion:0},{...snapshot,configVersion:"7"},{...snapshot,operatingMode:"OTHER"},{...snapshot,uiPreset:"OTHER"},{...snapshot,updatedAtUtc:"invalid"}])assert.equal(parseLotCapabilities(v,lotId),null);
});
test("confirmed mutation must match scope, next version and all requested values",()=>{
 assert.deepEqual(confirmedCapabilityReceipt({...snapshot,configVersion:8},scope,update),{...snapshot,configVersion:8});
 for(const v of [{...snapshot,lotId:other,configVersion:8},{...snapshot,configVersion:7},{...snapshot,configVersion:9},{...snapshot,configVersion:8,uiPreset:"STANDARD"},{...snapshot,configVersion:8,operatingMode:"AUTOMATED"},{...snapshot,configVersion:8,capabilities:snapshot.capabilities.map((c,i)=>i===0?{...c,enabled:false}:c)}])assert.equal(confirmedCapabilityReceipt(v,scope,update),null);
 for(const v of [{...update,reason:"x"},{...update,capabilities:{}},{...update,capabilities:{...update.capabilities,extra:true}},{...update,capabilities:{...update.capabilities,PHOTO_CAPTURE:"true"}}])assert.equal(validCapabilityUpdate(v),false);
});
