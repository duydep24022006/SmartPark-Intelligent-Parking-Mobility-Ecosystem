import assert from "node:assert/strict";
import test from "node:test";
import { parseGateWorkspace, gatePresentation } from "../types/gate-workspace.ts";
import { CAPABILITY_KEYS, parseLotCapabilities, capabilityMap, confirmedCapabilityReceipt } from "../../lot/types/lot-capability-state.ts";
const lotId = "11000000-0000-4000-8000-000000000001";
const otherLot = "11000000-0000-4000-8000-000000000002";
const enabled = ["MANUAL_ENTRY", "CASH_PAYMENT", "MULTI_GATE"];
const workspace = { lotId, operatingMode: "MANUAL", configVersion: 0, actorRoles: ["OWNER"], enabledCapabilities: enabled, allowedActions: ["GATE_MANUAL_ENTRY", "GATE_MANUAL_EXIT", "COLLECT_CASH_PAYMENT"] };
const snapshot = { lotId, lotName: "STAGING DEMO A (synthetic)", lotStatus: "ACTIVE", lotType: "COMMERCIAL", environment: "OUTDOOR", operatingMode: "MANUAL", uiPreset: "STANDARD", configVersion: 0, capabilities: CAPABILITY_KEYS.map(capability => ({ capability, enabled: enabled.includes(capability), version: 0 })), updatedAtUtc: "2026-12-30T00:00:00Z" };
test("V001 initial config version zero confirms explicit manual admission but not camera/barrier", () => {
  assert.deepEqual(gatePresentation(parseGateWorkspace(workspace, lotId, "OWNER")), {confirmed:true,manualEntry:true,qr:false,photo:false,ocr:false,barrierSimulation:false,mode:"MANUAL"});
});
test("zero version cannot invent equipment or bypass role/lot", () => {
  const configured = {...workspace, enabledCapabilities:[...enabled,"QR_SCAN","PHOTO_CAPTURE"], allowedActions:[...workspace.allowedActions,"GATE_QR_SCAN"]};
  const policy = gatePresentation(parseGateWorkspace(configured,lotId,"OWNER"));
  assert.equal(policy.qr,true); assert.equal(policy.photo,true); assert.equal(policy.ocr,false); assert.equal(policy.barrierSimulation,false);
  assert.equal(parseGateWorkspace(configured,otherLot,"OWNER"),null);
  assert.equal(parseGateWorkspace(configured,lotId,"GUARD"),null);
});
test("initial canonical capabilities version zero and confirmed receipt version one", () => {
  const saved = parseLotCapabilities(snapshot, lotId);
  assert.ok(saved); assert.equal(saved.configVersion,0);
  const map = {...capabilityMap(saved),PHOTO_CAPTURE:true};
  const update = {operatingMode:"MANUAL",uiPreset:"STANDARD",capabilities:map,reason:"Synthetic camera enable"};
  const scope = {lotId,operatorId:"synthetic",role:"OWNER",expectedVersion:0};
  const receipt = {...snapshot,configVersion:1,capabilities:snapshot.capabilities.map(x=>({...x,enabled:map[x.capability]}))};
  assert.equal(confirmedCapabilityReceipt(receipt,scope,update)?.configVersion,1);
  assert.equal(confirmedCapabilityReceipt({...receipt,configVersion:0},scope,update),null);
  assert.equal(parseLotCapabilities(snapshot,otherLot),null);
});
test("negative, fractional, unsafe, textual and absent versions remain rejected", () => {
  for(const configVersion of [-1,0.5,Number.MAX_SAFE_INTEGER+1,"0",null,undefined]){
    assert.equal(parseGateWorkspace({...workspace,configVersion},lotId,"OWNER"),null);
    assert.equal(parseLotCapabilities({...snapshot,configVersion},lotId),null);
  }
});
