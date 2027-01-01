export type LotCapacityRead={lotId:string;capacity:number;present:number;held:number;available:number;lotType:string|null;operatingMode:string|null};
const obj=(v:unknown):v is Record<string,unknown>=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const LOT_TYPES: Readonly<Record<string,string>> = {
  COMMERCIAL:"Thương mại", MINI_APARTMENT:"Chung cư mini", RESIDENTIAL:"Cư dân / Chung cư",
  OFFICE:"Văn phòng", PUBLIC:"Công cộng", HOUSEHOLD:"Hộ gia đình",
};
const MODES: Readonly<Record<string,string>> = {MANUAL:"Thủ công", SEMI_AUTOMATED:"Bán tự động", AUTOMATED:"Tự động"};
const ROLES: Readonly<Record<string,string>> = {OWNER:"Chủ bãi", MANAGER:"Quản lý", GUARD:"Bảo vệ"};
const label=(map:Readonly<Record<string,string>>,value:unknown):string|null=>
  typeof value==="string"&&Object.hasOwn(map,value)?map[value]!:null;
export const lotTypeLabel=(value:unknown)=>label(LOT_TYPES,value);
export const operatingModeLabel=(value:unknown)=>label(MODES,value);
export const lotRoleLabel=(value:unknown)=>label(ROLES,value);
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;

/** Selected lot only; present/held can exceed configured capacity. Never invent availability. */
export function parseLotCapacity(value:unknown,lotId:string):LotCapacityRead|null {
  if(!Array.isArray(value)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lotId))return null;
  const rows=value.filter(row=>obj(row)&&typeof row.id==="string"&&row.id.toLowerCase()===lotId.toLowerCase());
  if(rows.length!==1)return null;
  const row=rows[0];
  if(!obj(row)||!count(row.capacity)||!count(row.present)||!count(row.held)||!count(row.available)||row.available>row.capacity)return null;
  return {lotId,capacity:row.capacity,present:row.present,held:row.held,available:row.available,lotType:lotTypeLabel(row.lotType),operatingMode:operatingModeLabel(row.operatingMode)};
}
