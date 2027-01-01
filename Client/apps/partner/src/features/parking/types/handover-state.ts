export type HandoverPresence = {
  total:number; active:number; awaitingPayment:number; paidWaitingExit:number; exception:number;
  pendingPrice:number; knownTheftLocked:number; attentionTotal:number;
};
export type HandoverAttention = {
  sessionId:string; plate:string; entryAt:string;
  status:"ACTIVE"|"AWAITING_PAYMENT"|"PAID"|"EXCEPTION";
  pricingStatus:"LEGACY"|"PENDING_CALCULATION"|"FINALIZED";
  recordedFeeVnd:number|null; knownTheftLocked:boolean;
};
export type AssistedReceipts = {verifiedCount:number; verifiedAmountVnd:number|null;
  coverage:"NONE_RECORDED"|"VERIFIED_RECORDS_ONLY"|"UNKNOWN_PROVENANCE"};
export type HandoverShift = {
  state:"NO_OPEN_SHIFT"|"RECORDED_OPEN_SHIFT"; shiftId:string|null; openedAt:string|null;
  openingCashVnd:null; countedCashVnd:null; expectedCashVnd:null; differenceVnd:null;
  assistedTopups:AssistedReceipts|null; recordedParkingCashPaymentCount:number|null; verifiedParkingCashVnd:null;
};
export type HandoverSnapshot = {
  lotId:string; asOf:string; shiftManagementEnabled:boolean; photoCaptureEnabled:boolean;
  presence:HandoverPresence; attention:HandoverAttention[]; attentionTruncated:boolean;
  ownShift:HandoverShift; lotRecordedOpenShiftCount:number|null;
  entryEvidence:{retainedReady:number;reserved:number;unavailable:number;noAssociation:number};
  recordedManualMissingEntry:number;
  exceptions:{openSessionExceptions:number;openDeviceIncidents:number;completeQueue:false};
};
type Obj = Record<string,unknown>;
const obj=(v:unknown):v is Obj=>v!==null && typeof v==="object" && !Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==="number" && Number.isSafeInteger(v) && v>=0;
const nullableCount=(v:unknown):v is number|null=>v===null || count(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const instant=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(v)&&Number.isFinite(Date.parse(v));
const flag=(v:unknown):v is boolean=>typeof v==="boolean";
function counts<T extends readonly string[]>(v:unknown,keys:T):v is Record<T[number],number> {
  return obj(v)&&keys.every(k=>count(v[k]));
}
function receipt(v:unknown):v is AssistedReceipts {
  if(!obj(v)||!count(v.verifiedCount)||!nullableCount(v.verifiedAmountVnd))return false;
  if(v.coverage==="NONE_RECORDED")return v.verifiedCount===0&&v.verifiedAmountVnd===null;
  if(v.coverage==="UNKNOWN_PROVENANCE")return v.verifiedAmountVnd===null;
  return v.coverage==="VERIFIED_RECORDS_ONLY"&&v.verifiedCount>0&&v.verifiedAmountVnd!==null&&v.verifiedAmountVnd>0;
}
function shift(v:unknown):v is HandoverShift {
  if(!obj(v)||v.openingCashVnd!==null||v.countedCashVnd!==null||v.expectedCashVnd!==null||
     v.differenceVnd!==null||v.verifiedParkingCashVnd!==null)return false;
  if(v.state==="NO_OPEN_SHIFT")return v.shiftId===null&&v.openedAt===null&&v.assistedTopups===null&&v.recordedParkingCashPaymentCount===null;
  return v.state==="RECORDED_OPEN_SHIFT"&&uuid(v.shiftId)&&instant(v.openedAt)&&receipt(v.assistedTopups)&&count(v.recordedParkingCashPaymentCount);
}
function attentionRow(v:unknown):v is HandoverAttention {
  return obj(v)&&uuid(v.sessionId)&&typeof v.plate==="string"&&v.plate.trim().length>0&&v.plate.length<=20&&instant(v.entryAt)&&
    (v.status==="ACTIVE"||v.status==="AWAITING_PAYMENT"||v.status==="PAID"||v.status==="EXCEPTION")&&
    (v.pricingStatus==="LEGACY"||v.pricingStatus==="PENDING_CALCULATION"||v.pricingStatus==="FINALIZED")&&
    nullableCount(v.recordedFeeVnd)&&(v.pricingStatus!=="PENDING_CALCULATION"||v.recordedFeeVnd===null)&&flag(v.knownTheftLocked)&&
    (v.status!=="ACTIVE"||v.pricingStatus==="PENDING_CALCULATION"||v.knownTheftLocked);
}
/** Unknown or contradictory snapshots are not rendered as zero or retained stale data. */
export function parseHandover(v:unknown,lotId:string):HandoverSnapshot|null {
  if(!obj(v)||!uuid(v.lotId)||v.lotId.toLowerCase()!==lotId.toLowerCase()||!instant(v.asOf)||
     !flag(v.shiftManagementEnabled)||!flag(v.photoCaptureEnabled)||!flag(v.attentionTruncated)||
     !shift(v.ownShift)||!nullableCount(v.lotRecordedOpenShiftCount)||!count(v.recordedManualMissingEntry))return null;
  const p=v.presence,e=v.entryEvidence,x=v.exceptions;
  if(!counts(p,["total","active","awaitingPayment","paidWaitingExit","exception","pendingPrice","knownTheftLocked","attentionTotal"] as const)||
     !counts(e,["retainedReady","reserved","unavailable","noAssociation"] as const)||
     !obj(x)||x.completeQueue!==false||!counts(x,["openSessionExceptions","openDeviceIncidents"] as const))return null;
  if(p.active+p.awaitingPayment+p.paidWaitingExit+p.exception!==p.total||
     p.pendingPrice>p.total||p.knownTheftLocked>p.total||p.attentionTotal>p.total||
     e.retainedReady+e.reserved+e.unavailable+e.noAssociation!==p.total||v.recordedManualMissingEntry>p.total)return null;
  // Backend attention is the union of non-ACTIVE, pending-price and known theft-lock.
  // Count groups can overlap, so use union bounds rather than adding them as disjoint.
  const nonActive=p.awaitingPayment+p.paidWaitingExit+p.exception;
  if(p.attentionTotal<Math.max(nonActive,p.pendingPrice,p.knownTheftLocked)||
     p.attentionTotal>Math.min(p.total,nonActive+p.pendingPrice+p.knownTheftLocked))return null;
  if(!Array.isArray(v.attention)||v.attention.length!==Math.min(p.attentionTotal,20)||
     v.attentionTruncated!==(p.attentionTotal>v.attention.length)||!v.attention.every(attentionRow))return null;
  const ids=new Set<string>();
  const seen={ACTIVE:0,AWAITING_PAYMENT:0,PAID:0,EXCEPTION:0,pending:0,theft:0};
  for(let i=0;i<v.attention.length;i++){
    const row=v.attention[i]!,prior=v.attention[i-1];
    const id=row.sessionId.toLowerCase();
    if(ids.has(id)||(prior&&Date.parse(prior.entryAt)>Date.parse(row.entryAt)))return null;
    ids.add(id);
    seen[row.status]++;
    if(row.pricingStatus==="PENDING_CALCULATION")seen.pending++;
    if(row.knownTheftLocked)seen.theft++;
  }
  // Every non-ACTIVE session is in the union; the rest are ACTIVE attention rows.
  // Each aggregate must be explainable by the visible rows plus at most the
  // number omitted. For a complete list this becomes exact equality.
  const omitted=p.attentionTotal-v.attention.length;
  const expectedActive=p.attentionTotal-nonActive;
  const groups=[
    [seen.ACTIVE,expectedActive],
    [seen.AWAITING_PAYMENT,p.awaitingPayment],
    [seen.PAID,p.paidWaitingExit],
    [seen.EXCEPTION,p.exception],
    [seen.pending,p.pendingPrice],
    [seen.theft,p.knownTheftLocked],
  ] as const;
  if(groups.some(([visible,aggregate])=>visible>aggregate||aggregate-visible>omitted))return null;
  if(expectedActive-seen.ACTIVE>(p.pendingPrice-seen.pending)+(p.knownTheftLocked-seen.theft))return null;
  return {
    lotId:v.lotId,asOf:v.asOf,shiftManagementEnabled:v.shiftManagementEnabled,photoCaptureEnabled:v.photoCaptureEnabled,
    presence:p,attention:v.attention,attentionTruncated:v.attentionTruncated,ownShift:v.ownShift,
    lotRecordedOpenShiftCount:v.lotRecordedOpenShiftCount,entryEvidence:e,recordedManualMissingEntry:v.recordedManualMissingEntry,
    exceptions:{openSessionExceptions:x.openSessionExceptions,openDeviceIncidents:x.openDeviceIncidents,completeQueue:false},
  };
}
