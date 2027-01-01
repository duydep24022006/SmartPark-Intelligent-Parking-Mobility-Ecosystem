import {MAX_EVIDENCE_BYTES,normalizeEvidencePlate} from "./gate-evidence";
export const walkInEntryUiEnabled=process.env.NEXT_PUBLIC_SMARTPARK_WALK_IN_ENTRY_ENABLED==="true";
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
export const ordinaryQr=(v:unknown):v is string=>typeof v==="string"&&/^SP-WALK-IN-ENTRY-[A-Za-z0-9_-]{43}$/.test(v);
export const vehicleTypes=["CAR","MOTORBIKE","BICYCLE","EBIKE","TRUCK"] as const;
export type VehicleType=typeof vehicleTypes[number];
export type WalkInScope={lotId:string;operatorId:string;role:"OWNER"|"MANAGER"|"GUARD"};
export type GateDirectory={lotId:string;entryConfigured:boolean;photoMode:"PHOTO_REQUIRED"|"NO_CAMERA"|"PHOTO_UNAVAILABLE"|"UNKNOWN";ocrConfigured:boolean;gates:{gateId:string;code:string;direction:"ENTRY"|"BOTH"}[]};
export type Claim={claimId:string;capturedAt:string;expiresAt:string;state:"AWAITING_STORAGE"|"READY_FOR_CONFIRMATION"|"ATTACHED"|"EXPIRED"};
export type Verified={lotId:string;expiresAt:string};
export type ConfirmCommand={entryQr:string;gateId:string;actualPlate:string;actualVehicleType:VehicleType;physicalConfirmed:true}&(
  {evidenceState:"VERIFIED_CAPTURE";evidenceClaimId:string}|{evidenceState:"MISSING_MANUAL";missingEvidenceReason:string});
export type Confirmed={sessionId:string;lotId:string;gateId:string;plate:string;vehicleType:VehicleType;tariffId:string;tariffVersion:number;entryAt:string;
  evidenceState:"VERIFIED_CAPTURE"|"MISSING_MANUAL";pricingStatus:"PENDING_CALCULATION";totalFee:null;paymentAuthorized:false;exitAuthorized:false;idempotentReplay:boolean;evidenceClaimId?:string};
export type WalkInAction={kind:"directory"}|{kind:"verify";token:string}|{kind:"stage";gateId:string;requestId:string;plate:string;vehicleType:VehicleType;photo:Blob}|
  {kind:"status";gateId:string;requestId:string}|{kind:"confirm";requestId:string;command:ConfirmCommand};
export type WalkInResult={ok:true;data:GateDirectory|Claim|Verified|Confirmed}|{ok:false;status:number;message:string};
export const walkInFailure=(status:number):WalkInResult=>({ok:false,status,message:status===401||status===403?"Phiên hoặc quyền đã thay đổi. Kiểm tra đăng nhập và bãi xe.":status===429?"Thao tác quá nhanh. Vui lòng chờ.":status===422?"Dữ liệu hoặc mã đã hết hạn/không hợp lệ. Kiểm tra lại.":status===409?"Yêu cầu chưa được xác nhận. Kiểm tra lại trạng thái.":status===413?"Ảnh vượt giới hạn 512 KiB.":status===404?"Chưa tìm thấy tính năng hoặc yêu cầu này.":"Chưa nhận được xác nhận từ máy chủ. Không thực hiện lại bằng yêu cầu khác."});
const obj=(v:unknown):v is Record<string,unknown>=>Boolean(v&&typeof v==="object"&&!Array.isArray(v));
const instant=(v:unknown):v is string=>typeof v==="string"&&Number.isFinite(Date.parse(v));
const isVehicle=(v:unknown):v is VehicleType=>vehicleTypes.includes(v as VehicleType);
function directory(v:unknown,lot:string):v is GateDirectory{
 if(!obj(v)||Object.keys(v).length!==5||v.lotId!==lot||typeof v.entryConfigured!=="boolean"||typeof v.ocrConfigured!=="boolean"||
  !["PHOTO_REQUIRED","NO_CAMERA","PHOTO_UNAVAILABLE","UNKNOWN"].includes(String(v.photoMode))||!Array.isArray(v.gates))return false;
 const ids=new Set<string>();for(const g of v.gates){if(!obj(g)||Object.keys(g).length!==3||!uuid(g.gateId)||ids.has(g.gateId)||typeof g.code!=="string"||!g.code.trim()||g.code.length>30||(g.direction!=="ENTRY"&&g.direction!=="BOTH"))return false;ids.add(g.gateId);}
 return (!v.entryConfigured||(ids.size>0&&["PHOTO_REQUIRED","NO_CAMERA"].includes(String(v.photoMode))))&&(!v.ocrConfigured||(v.entryConfigured&&v.photoMode==="PHOTO_REQUIRED"));
}
function claim(v:unknown,upload:boolean):v is Claim{
 return obj(v)&&Object.keys(v).length===4&&uuid(v.claimId)&&instant(v.capturedAt)&&instant(v.expiresAt)&&
  Date.parse(v.expiresAt)>Date.parse(v.capturedAt)&&Date.parse(v.expiresAt)-Date.parse(v.capturedAt)<=900000&&
  (upload?["READY_FOR_CONFIRMATION","ATTACHED"]:["READY_FOR_CONFIRMATION","ATTACHED","AWAITING_STORAGE","EXPIRED"]).includes(String(v.state));
}
function verified(v:unknown,lot:string):v is Verified{return obj(v)&&Object.keys(v).length===2&&v.lotId===lot&&instant(v.expiresAt);}
function confirmed(v:unknown,lot:string,cmd:ConfirmCommand,status:number):v is Confirmed{
 return obj(v)&&uuid(v.sessionId)&&v.lotId===lot&&v.gateId===cmd.gateId&&v.plate===normalizeEvidencePlate(cmd.actualPlate)&&v.vehicleType===cmd.actualVehicleType&&
  uuid(v.tariffId)&&typeof v.tariffVersion==="number"&&Number.isSafeInteger(v.tariffVersion)&&v.tariffVersion>0&&instant(v.entryAt)&&
  v.evidenceState===cmd.evidenceState&&v.pricingStatus==="PENDING_CALCULATION"&&v.totalFee===null&&v.paymentAuthorized===false&&v.exitAuthorized===false&&
  v.idempotentReplay===(status===200)&&
  (cmd.evidenceState==="VERIFIED_CAPTURE"?Object.keys(v).length===15&&v.evidenceClaimId===cmd.evidenceClaimId:Object.keys(v).length===14);
}
export async function sendWalkInAction(token:string,scope:WalkInScope,a:WalkInAction):Promise<WalkInResult>{
 if(!uuid(scope.lotId)||!scope.operatorId)return walkInFailure(403);
 const base="/api/backend/api/v1/partner/lots/"+scope.lotId;
 let path="",method="GET",body:BodyInit|undefined;
 const headers=new Headers({authorization:"Bearer "+token});
 switch(a.kind){
  case "directory":path=base+"/walk-in-entry/gates";break;
  case "verify":
    if(!ordinaryQr(a.token))return walkInFailure(422);
    path=base+"/walk-in-entry-qr/verify";method="POST";headers.set("content-type","application/json");body=JSON.stringify({qrToken:a.token});break;
  case "stage":
    if(!uuid(a.gateId)||!uuid(a.requestId)||!/^[A-Z0-9]{5,15}$/.test(a.plate)||!isVehicle(a.vehicleType)||a.photo.type!=="image/jpeg"||a.photo.size<1||a.photo.size>MAX_EVIDENCE_BYTES)return walkInFailure(422);
    path=base+"/gates/"+a.gateId+"/walk-in-entry-evidence";method="POST";body=a.photo;
    headers.set("content-type","image/jpeg");headers.set("idempotency-key",a.requestId);headers.set("x-actual-plate",a.plate);headers.set("x-vehicle-type",a.vehicleType);break;
  case "status":
    if(!uuid(a.gateId)||!uuid(a.requestId))return walkInFailure(422);
    path=base+"/gates/"+a.gateId+"/walk-in-entry-evidence/"+a.requestId;break;
  case "confirm":
    if(!uuid(a.requestId)||!uuid(a.command.gateId)||!ordinaryQr(a.command.entryQr))return walkInFailure(422);
    path=base+"/walk-in-entry/confirm";method="POST";headers.set("content-type","application/json");headers.set("idempotency-key",a.requestId);body=JSON.stringify(a.command);break;
 }
 try{
  const r=await fetch(path,{method,headers,body,credentials:"omit",cache:"no-store",redirect:"error"});
  if(!r.ok)return walkInFailure(r.status);
  const data:unknown=await r.json();
  if(a.kind==="directory"&&r.status===200&&directory(data,scope.lotId))return {ok:true,data};
  if(a.kind==="verify"&&r.status===200&&verified(data,scope.lotId))return {ok:true,data};
  if((a.kind==="stage"||a.kind==="status")&&r.status===200&&claim(data,a.kind==="stage"))return {ok:true,data};
  if(a.kind==="confirm"&&(r.status===201||r.status===200)&&confirmed(data,scope.lotId,a.command,r.status))return {ok:true,data};
  return walkInFailure(502);
 }catch{return walkInFailure(0);}
}
