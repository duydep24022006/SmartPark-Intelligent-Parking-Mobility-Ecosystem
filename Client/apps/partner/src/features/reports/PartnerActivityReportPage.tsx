"use client";

import Link from "next/link";
import {useCallback,useEffect,useState} from "react";
import {PartnerShell} from "@/components/PartnerShell";
import {usePartner} from "@/providers/PartnerContext";
import type {ApiResult} from "@smartpark/ui";
import {hanoiToday,offsetDay,rangeDays,parseReport,type ReportRange,type ActivityReport} from "./activity-report";

const fmt=(v:number|bigint)=>v.toLocaleString("vi-VN");
const types={MOTORBIKE:"Xe máy",CAR:"Ô tô",BICYCLE:"Xe đạp",EBIKE:"Xe điện",TRUCK:"Xe tải"};
const channels={CASH:"Bản ghi tiền mặt",WALLET:"Bản ghi ví",OTHER:"Bản ghi khác"};
function Metric({label,value}:{label:string;value:string}){
 return <div className="min-w-0 rounded-lg border border-border-default bg-surface p-3">
  <dt className="text-sm text-text-secondary">{label}</dt><dd className="mt-1 break-words text-lg font-semibold text-primary-navy">{value}</dd>
 </div>;
}
function Results({report:r}:{report:ActivityReport}){
 const total=(key:"entries"|"exits")=>fmt(r.days.reduce((n,d)=>n+BigInt(d[key]),0n));
 const max=Math.max(1,...r.days.flatMap(d=>[d.entries,d.exits]));
 const p=r.currentPresence,c=r.currentCapacity;
 return <div className="space-y-6" data-report-results>
  <section className="space-y-3" aria-label="Hoạt động trong kỳ">
   <h2 className="text-lg font-semibold">Hoạt động ghi nhận từ {r.from} đến {r.to}</h2>
   <p className="text-sm text-text-secondary">Theo ngày Hà Nội; số phiên xe ghi nhận, không phải phép đo thiết bị cổng.</p>
   <dl className="grid grid-cols-2 gap-3"><Metric label="Lượt xe vào" value={total("entries")}/><Metric label="Lượt xe ra" value={total("exits")}/></dl>
   <div className="rounded-lg border border-border-default bg-surface p-3">
    <h3 className="font-semibold">Lượt xe theo ngày</h3>
    <ul className="mt-3 space-y-3">{r.days.map(d=><li key={d.date} className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
     <span className="text-sm">{d.date}</span>
     <div className="min-w-0 space-y-1">{(["entries","exits"] as const).map((k)=><div key={k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
      <div aria-hidden="true" className="h-2 rounded bg-surface-subtle"><div className={k==="entries"?"h-2 rounded bg-action-blue":"h-2 rounded bg-brand-yellow"} style={{width:(100*d[k]/max)+"%"}}/></div>
      <span className="text-xs">{k==="entries"?"Vào":"Ra"} {fmt(d[k])}</span>
     </div>)}</div>
    </li>)}</ul>
   </div>
   <h3 className="font-semibold">Theo loại phương tiện</h3>
   <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{r.vehicles.map(v=><Metric key={v.type} label={types[v.type]} value={fmt(v.entries)+" vào · "+fmt(v.exits)+" ra"}/>)}</dl>
  </section>
  <section className="space-y-3" aria-label="Sức chứa hiện tại">
   <h2 className="text-lg font-semibold">Sức chứa hiện tại (không theo kỳ lọc)</h2>
   <p className="text-sm text-text-secondary">Đánh dấu trả phí không đồng nghĩa xe đã ra. Phiên chờ tính phí có thể nằm trong các trạng thái khác.</p>
   <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
    <Metric label="Xe đang gửi" value={fmt(BigInt(p.active)+BigInt(p.awaitingPayment)+BigInt(p.paidWaitingExit)+BigInt(p.exception))}/>
    <Metric label="Chờ thanh toán" value={fmt(p.awaitingPayment)}/><Metric label="Đã đánh dấu trả phí, chưa ra" value={fmt(p.paidWaitingExit)}/>
    <Metric label="Chờ tính phí" value={fmt(p.pendingPrice)}/><Metric label="Ngoại lệ" value={fmt(p.exception)}/>
    <Metric label="Tổng sức chứa" value={c?fmt(c.total):"Chưa xác nhận"}/><Metric label="Đang giữ chỗ" value={c?fmt(c.held):"Chưa xác nhận"}/>
    <Metric label="Còn trống" value={c?fmt(c.available):"Chưa xác nhận"}/>
   </dl>
  </section>
  <section className="space-y-3" aria-label="Bản ghi thanh toán">
   <h2 className="text-lg font-semibold">Bản ghi thanh toán phí gửi xe</h2>
   <p className="text-sm text-text-secondary">Chỉ các bản ghi phí gửi xe phù hợp trong kỳ, không tính nạp ví hay suy ra tiền từ trạng thái phiên. Không phải tiền kiểm đếm, doanh thu ròng hoặc đối soát.</p>
   {r.parkingPaymentRecords.length?<dl className="grid gap-2 sm:grid-cols-3">{r.parkingPaymentRecords.map(v=><Metric key={v.channel} label={channels[v.channel]+" · "+fmt(v.count)+" bản ghi"} value={fmt(BigInt(v.recordedAmountVnd))+" đ"}/>)}</dl>:<p>Không có bản ghi phù hợp trong kỳ.</p>}
   <dl className="grid grid-cols-2 gap-3"><Metric label="Tiền mặt đã đối soát" value="Chưa xác nhận"/><Metric label="Doanh thu ròng / phí nền tảng" value="Chưa xác nhận"/></dl>
  </section>
 </div>;
}
type Reader=(range:ReportRange,signal:AbortSignal)=>Promise<ApiResult<unknown>>;
type State={id:number;kind:"ready";report:ActivityReport}|{id:number;kind:"error"}|{id:number;kind:"forbidden"};
function Report({lot,read}:{lot:string;read:Reader}){
 const today=hanoiToday();
 const [draft,setDraft]=useState<ReportRange>(()=>({from:offsetDay(today,-6),to:today}));
 const [request,setRequest]=useState(()=>({range:draft,id:0})),[state,setState]=useState<State|null>(null);
 const valid=rangeDays(draft)!==null&&draft.to<=today;
 useEffect(()=>{
  const abort=new AbortController();
  const timeout=setTimeout(()=>{abort.abort();setState({id:request.id,kind:"error"});},15000);
  void read(request.range,abort.signal).then(res=>{
   if(abort.signal.aborted)return;
   clearTimeout(timeout);
   const report=res.ok?parseReport(res.data,lot,request.range):null;
   setState(report?{id:request.id,kind:"ready",report}:{id:request.id,kind:res.status===401||res.status===403?"forbidden":"error"});
  }).catch(()=>{if(!abort.signal.aborted){clearTimeout(timeout);setState({id:request.id,kind:"error"});}});
  return()=>{clearTimeout(timeout);abort.abort();};
 },[lot,read,request]);
 const current=state?.id===request.id?state:null;
 return <div className="space-y-5">
  <form className="grid gap-3 rounded-lg border border-border-default bg-surface p-3 sm:grid-cols-3 sm:items-end" onSubmit={e=>{e.preventDefault();if(valid)setRequest(old=>({range:{...draft},id:old.id+1}));}}>
   <label className="text-sm font-semibold">Từ ngày<input type="date" value={draft.from} max={today} onChange={e=>setDraft(v=>({...v,from:e.target.value}))} className="mt-1 block min-h-11 w-full rounded border border-border-default px-2"/></label>
   <label className="text-sm font-semibold">Đến ngày<input type="date" value={draft.to} max={today} onChange={e=>setDraft(v=>({...v,to:e.target.value}))} className="mt-1 block min-h-11 w-full rounded border border-border-default px-2"/></label>
   <button disabled={!valid} className="min-h-11 rounded bg-action-blue px-3 font-semibold text-white disabled:opacity-50">Xem báo cáo</button>
   {!valid&&<p role="status" className="text-sm sm:col-span-3">Chọn khoảng ngày hợp lệ tối đa 31 ngày, không chọn ngày tương lai.</p>}
  </form>
  <p role="status" className="text-sm text-text-secondary">{!current?"Đang tải báo cáo…":current.kind==="error"?"Chưa xác nhận báo cáo. Vui lòng xem lại.":current.kind==="forbidden"?"Không có quyền đọc báo cáo.":"Ghi nhận lúc "+new Date(current.report.asOf).toLocaleString("vi-VN",{timeZone:"Asia/Ho_Chi_Minh"})}</p>
  {current?.kind==="ready"&&<Results report={current.report}/>}
 </div>;
}

export default function PartnerActivityReportPage(){
 const {currentUser,role,selectedLotId,currentLot,backendConnected,offlineMode,loadState,gateWorkspaceRevision,readActivityReport}=usePartner();
 const [online,setOnline]=useState(true);
 useEffect(()=>{const sync=()=>setOnline(navigator.onLine);sync();window.addEventListener("online",sync);window.addEventListener("offline",sync);return()=>{window.removeEventListener("online",sync);window.removeEventListener("offline",sync);};},[]);
 const actor=currentUser?.userId??"";
 const manager=(role==="OWNER"||role==="MANAGER");
 const scope=manager&&online&&backendConnected&&!offlineMode&&loadState.lots==="ready"&&currentLot.id===selectedLotId&&actor&&
    currentUser?.grants.some(g=>g.lotId===selectedLotId&&g.role===role)
    ?JSON.stringify([actor,role,selectedLotId,gateWorkspaceRevision]):null;
 const read=useCallback((range:ReportRange,signal:AbortSignal)=>readActivityReport(selectedLotId,role,actor,range.from,range.to,signal),[readActivityReport,selectedLotId,role,actor]);
 return <PartnerShell title="Thống kê bãi xe">
  {!manager?<div className="rounded-lg border border-border-default p-4"><p>Chỉ chủ bãi hoặc quản lý được xem thống kê của bãi.</p><Link className="text-action-blue underline" href="/operations/handover">Xem bàn giao ca của tôi</Link></div>:
   !scope?<p role="status">Chưa xác nhận bãi, quyền hoặc kết nối. Không hiển thị dữ liệu cũ.</p>:
   <Report key={scope} lot={selectedLotId} read={read}/>}
 </PartnerShell>;
}
