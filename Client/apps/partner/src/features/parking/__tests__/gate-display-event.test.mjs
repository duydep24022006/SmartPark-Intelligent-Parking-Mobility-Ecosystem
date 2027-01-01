import assert from "node:assert/strict";
import test from "node:test";
import {parseDisplayEvent,redactExpired} from "../types/gate-display-event.ts";

const timestamp=Date.parse("2026-12-31T10:00:00.000Z");
const raw={actorId:"synthetic-operator",actorRole:"GUARD",publisherId:"synthetic-publisher",lotId:"synthetic-lot",
  lotName:"Synthetic lot",lane:"Synthetic lane",status:"ENTRY_WELCOME",updatedAt:new Date(timestamp).toISOString(),
  plate:"SYNTH-PLATE",entryTime:"SYNTH-ENTRY",fee:1234,sessionCode:"SYNTH-SESSION",barrierOpen:true,
  qrPayload:"SYNTH-QR",qrCaption:"SYNTH-CAPTION",headline:"SYNTH-UNUSED-HEADLINE",instruction:"SYNTH-UNUSED-INSTRUCTION"};

test("G02 parser only retains allowlisted fields; raw extras cannot modify display state",()=>{
  const input={...raw,expired:true,timestamp:0,unknownToken:"SYNTH-RAW-TOKEN",extraPayload:{photo:"SYNTH-RAW-PHOTO"}};
  const event=parseDisplayEvent(input,timestamp+100);
  assert(event);assert.deepEqual(Object.keys(event).sort(),["actorId","actorRole","publisherId","lotId","lotName","lane","status","updatedAt","timestamp","plate","entryTime","fee","sessionCode","barrierOpen","qrPayload","qrCaption"].sort());
  assert.equal(event.timestamp,timestamp);assert.equal(event.expired,undefined);assert.equal(event.plate,raw.plate);assert.equal(event.qrPayload,raw.qrPayload);
  assert.doesNotMatch(JSON.stringify(event),/SYNTH-RAW|SYNTH-UNUSED/);
});

test("expired event contains historical scope/tag only, even if unexpected raw keys were supplied",()=>{
  const parsed=parseDisplayEvent(raw,timestamp+100);assert(parsed);
  const stale=redactExpired({...parsed,rawNested:{photo:"SYNTH-RAW-PHOTO"},headline:"SYNTH-UNUSED",instruction:"SYNTH-UNUSED"});
  assert.equal(stale.expired,true);assert.equal(stale.barrierOpen,null);assert.equal(stale.plate,"");assert.equal(stale.entryTime,"");assert.equal(stale.sessionCode,"");assert.equal(stale.fee,null);
  assert.equal(stale.actorId,raw.actorId);assert.equal(stale.lotId,raw.lotId);assert.equal(stale.publisherId,raw.publisherId);assert.equal(stale.timestamp,timestamp);
  assert.doesNotMatch(JSON.stringify(stale),/SYNTH-RAW|SYNTH-UNUSED|SYNTH-PLATE|SYNTH-ENTRY|SYNTH-SESSION|SYNTH-QR|SYNTH-CAPTION/);
  assert.equal(Object.hasOwn(stale,"qrPayload"),false);assert.equal(Object.hasOwn(stale,"rawNested"),false);
});

test("invalid expected types and future timestamps rejected, missing signal stays unknown",()=>{
  for(const override of [{actorRole:"ADMIN"},{publisherId:""},{status:"UNKNOWN"},{fee:NaN},{fee:-1},{plate:{secret:"bad"}},{updatedAt:new Date(timestamp+1000).toISOString()}]){
    assert.equal(parseDisplayEvent({...raw,...override},timestamp),null);
  }
  const event=parseDisplayEvent({...raw,barrierOpen:"true",qrPayload:{secret:"bad"}},timestamp);assert(event);assert.equal(event.barrierOpen,null);assert.equal(event.qrPayload,undefined);
});

test("null price only permitted for nonpayment display events; genuine numeric zero remains",()=>{
  assert.equal(parseDisplayEvent({...raw,fee:null},timestamp)?.fee,null);
  for(const status of ["AWAITING_PAYMENT","PAID_OPEN_BARRIER"]){
    assert.equal(parseDisplayEvent({...raw,status,fee:null},timestamp),null);
    assert.equal(parseDisplayEvent({...raw,status,fee:0},timestamp)?.fee,0);
  }
});
