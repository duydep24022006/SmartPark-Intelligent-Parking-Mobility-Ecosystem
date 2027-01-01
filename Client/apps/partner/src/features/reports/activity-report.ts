type Range={from:string;to:string};
export type ReportRange=Range;
const dayMs=86400000;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
const date=(v:unknown):v is string=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!v.startsWith("0000")&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const stamp=(v:unknown):v is string=>{
 if(typeof v!=="string")return false;
 const match=/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,6})?Z$/.exec(v);
 if(!match||match[1]!.startsWith("0000"))return false;
 const millis=Date.parse(match[1]+"Z");
 return Number.isFinite(millis)&&new Date(millis).toISOString().slice(0,19)===match[1];
};
const money=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,39})$/.test(v);
export function rangeDays(range:Range):number|null {
 if(!date(range.from)||!date(range.to))return null;
 const n=1+(Date.parse(range.to)-Date.parse(range.from))/dayMs;
 return Number.isInteger(n)&&n>=1&&n<=31?n:null;
}
export function hanoiToday(now=new Date()):string {
 return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
}
export function offsetDay(value:string,offset:number):string {
 return new Date(Date.parse(value)+offset*dayMs).toISOString().slice(0,10);
}
export const vehicleTypes=["MOTORBIKE","CAR","BICYCLE","EBIKE","TRUCK"] as const;
type Activity={entries:number;exits:number};
type Day=Activity&{date:string};
type Vehicle=Activity&{type:typeof vehicleTypes[number]};
type Presence={active:number;awaitingPayment:number;paidWaitingExit:number;exception:number;pendingPrice:number};
type Capacity={total:number;present:number;held:number;available:number;observedAt:string};
type Payment={channel:"CASH"|"WALLET"|"OTHER";count:number;recordedAmountVnd:string};
export type ActivityReport=Range&{lotId:string;asOf:string;days:Day[];vehicles:Vehicle[];currentPresence:Presence;currentCapacity:Capacity|null;parkingPaymentRecords:Payment[];reconciledCashVnd:null;netRevenueVnd:null};
const sums=(rows:Activity[],key:keyof Activity)=>rows.reduce((n,r)=>n+BigInt(r[key]),0n);
export function parseReport(v:unknown,lotId:string,range:Range):ActivityReport|null {
 const n=rangeDays(range);
 if(!n||!obj(v)||v.lotId!==lotId||v.from!==range.from||v.to!==range.to||!stamp(v.asOf)||range.to>hanoiToday(new Date(v.asOf))||
   v.reconciledCashVnd!==null||v.netRevenueVnd!==null||!Array.isArray(v.days)||v.days.length!==n||
   !Array.isArray(v.vehicles)||v.vehicles.length!==vehicleTypes.length)return null;
 const days:Day[]=[],vehicles:Vehicle[]=[];
 for(const [i,d] of v.days.entries()){
   if(!obj(d)||d.date!==offsetDay(range.from,i)||!count(d.entries)||!count(d.exits))return null;
   days.push({date:d.date as string,entries:d.entries,exits:d.exits});
 }
 const seen=new Set<string>();
 for(const r of v.vehicles){
   if(!obj(r)||typeof r.type!=="string"||!vehicleTypes.some(t=>t===r.type)||seen.has(r.type)||!count(r.entries)||!count(r.exits))return null;
   seen.add(r.type);vehicles.push({type:r.type as Vehicle["type"],entries:r.entries,exits:r.exits});
 }
 if(sums(days,"entries")!==sums(vehicles,"entries")||sums(days,"exits")!==sums(vehicles,"exits"))return null;
 const p=v.currentPresence;
 if(!obj(p)||!count(p.active)||!count(p.awaitingPayment)||!count(p.paidWaitingExit)||!count(p.exception)||!count(p.pendingPrice))return null;
 const present=BigInt(p.active)+BigInt(p.awaitingPayment)+BigInt(p.paidWaitingExit)+BigInt(p.exception);
 if(present>BigInt(Number.MAX_SAFE_INTEGER)||BigInt(p.pendingPrice)>present)return null;
 const c=v.currentCapacity;
 if(c!==null&&(!obj(c)||!count(c.total)||!count(c.present)||!count(c.held)||!count(c.available)||
   BigInt(c.present)!==present||c.available>c.total||!stamp(c.observedAt)))return null;
 if(!Array.isArray(v.parkingPaymentRecords)||v.parkingPaymentRecords.length>3)return null;
 const payments:Payment[]=[];seen.clear();
 for(const r of v.parkingPaymentRecords){
   if(!obj(r)||typeof r.channel!=="string"||!["CASH","WALLET","OTHER"].includes(r.channel)||seen.has(r.channel)||
      !count(r.count)||!r.count||!money(r.recordedAmountVnd))return null;
   seen.add(r.channel);payments.push({channel:r.channel as Payment["channel"],count:r.count,recordedAmountVnd:r.recordedAmountVnd});
 }
 return {...range,lotId,asOf:v.asOf,days,vehicles,currentPresence:{active:p.active,awaitingPayment:p.awaitingPayment,paidWaitingExit:p.paidWaitingExit,exception:p.exception,pendingPrice:p.pendingPrice},
   currentCapacity:c===null?null:{total:c.total as number,present:c.present as number,held:c.held as number,available:c.available as number,observedAt:c.observedAt as string},
   parkingPaymentRecords:payments,reconciledCashVnd:null,netRevenueVnd:null};
}
