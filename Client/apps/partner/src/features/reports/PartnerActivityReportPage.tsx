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
type DonutSegment={label:string;value:bigint;color:string;detail?:string};
const activityColors=["#1d4ed8","#b45309"] as const;
const vehicleColors={MOTORBIKE:"#1d4ed8",CAR:"#0e7490",BICYCLE:"#7c3aed",EBIKE:"#b45309",TRUCK:"#475569"};
function Donut({title,caption,segments}:{title:string;caption:string;segments:DonutSegment[]}){
 const total=segments.reduce((n,s)=>n+s.value,0n);
 // Exact integer counts stay in the legend. Ratios approximate only SVG geometry.
 const arc=(value:bigint)=>total===0n?0:Number(value*100000000n/total)/1000000;
 const percent=(value:bigint)=>total===0n?"—":(Number((value*1000n+total/2n)/total)/10).toLocaleString("vi-VN",{minimumFractionDigits:1,maximumFractionDigits:1})+"%";
 let offset=0;
 return <figure className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-5">
  <figcaption><h3 className="font-title text-base font-semibold text-primary-navy">{title}</h3><p className="mt-1 text-sm text-text-secondary">{caption}</p></figcaption>
  <div className="mt-4 grid min-w-0 items-center gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
   <div className="relative mx-auto w-full max-w-[10rem]" data-donut>
    <svg aria-hidden="true" viewBox="0 0 160 160" className="w-full">
     <circle cx="80" cy="80" r="62" fill="none" stroke="#e2e8f0" strokeWidth="20"/>
     {segments.map(s=>{
       const length=arc(s.value),start=offset;offset+=length;
       return length>0?<circle key={s.label} cx="80" cy="80" r="62" pathLength="100" fill="none" stroke={s.color}
         strokeWidth="20" strokeDasharray={`${length} ${100-length}`} strokeDashoffset={-start} transform="rotate(-90 80 80)"/>:null;
     })}
    </svg>
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
     <span className="max-w-full break-all font-title text-xl font-bold leading-tight text-primary-navy sm:text-2xl">{fmt(total)}</span>
     <span className="text-xs text-text-secondary">Tổng lượt</span>
    </div>
   </div>
   <ul className="min-w-0 divide-y divide-border-default" aria-label={title+" — chú giải"}>
    {segments.map(s=><li key={s.label} className="flex min-w-0 items-start gap-2 py-2">
     <span aria-hidden="true" className="mt-1 h-3 w-3 shrink-0 rounded-sm" style={{backgroundColor:s.color}}/>
     <div className="min-w-0 flex-1"><p className="break-words text-sm font-semibold text-text-main">{s.label}</p>{s.detail&&<p className="text-xs text-text-secondary">{s.detail}</p>}</div>
     <div className="shrink-0 text-right"><p className="text-sm font-semibold tabular-nums">{fmt(s.value)}</p><p className="text-xs text-text-secondary">{percent(s.value)}</p></div>
    </li>)}
   </ul>
  </div>
  {total===0n&&<p className="mt-2 text-sm text-text-secondary">Không có lượt ghi nhận trong kỳ; chưa có tỷ trọng.</p>}
 </figure>;
}
function Results({report:r}:{report:ActivityReport}){
 const sum=(key:"entries"|"exits")=>r.days.reduce((n,d)=>n+BigInt(d[key]),0n);
 const entries=sum("entries"),exits=sum("exits");
 const p=r.currentPresence,c=r.currentCapacity;
 return <div className="space-y-6" data-report-results>
  <section className="space-y-3" aria-label="Hoạt động trong kỳ">
   <h2 className="text-lg font-semibold">Hoạt động ghi nhận từ {r.from} đến {r.to}</h2>
   <p className="text-sm text-text-secondary">Theo ngày Hà Nội; số phiên xe ghi nhận, không phải phép đo thiết bị cổng.</p>
   <dl className="grid grid-cols-2 gap-3"><Metric label="Lượt xe vào" value={fmt(entries)}/><Metric label="Lượt xe ra" value={fmt(exits)}/></dl>
   <div className="grid min-w-0 gap-3 xl:grid-cols-2">
    <Donut title="Tỷ trọng lượt vào / ra" caption="Mẫu số: tổng lượt vào + ra ghi nhận (không phải sức chứa)." segments={[
      {label:"Lượt vào",value:entries,color:activityColors[0]},{label:"Lượt ra",value:exits,color:activityColors[1]}
    ]}/>
    <Donut title="Cơ cấu phương tiện" caption="Tỷ trọng theo tổng lượt vào + ra của từng loại xe." segments={r.vehicles.map(v=>({
      label:types[v.type],value:BigInt(v.entries)+BigInt(v.exits),color:vehicleColors[v.type],detail:fmt(v.entries)+" vào · "+fmt(v.exits)+" ra"
    }))}/>
   </div>
   <section className="rounded-xl border border-border-default bg-surface p-3 sm:p-4" aria-label="Chi tiết theo ngày">
    <h3 className="font-semibold text-primary-navy">Chi tiết theo ngày</h3>
    <div className="mt-2 max-h-[18rem] overflow-y-auto">
     <table className="w-full text-sm tabular-nums">
      <caption className="sr-only">Lượt xe vào và ra ghi nhận theo từng ngày</caption>
      <thead className="sticky top-0 bg-surface-subtle text-text-secondary"><tr><th scope="col" className="px-2 py-2 text-left">Ngày</th><th scope="col" className="px-2 py-2 text-right">Lượt vào</th><th scope="col" className="px-2 py-2 text-right">Lượt ra</th></tr></thead>
      <tbody className="divide-y divide-border-default">{r.days.map(d=><tr key={d.date}><th scope="row" className="px-2 py-2 text-left font-medium">{d.date}</th><td className="px-2 py-2 text-right text-action-blue">{fmt(d.entries)}</td><td className="px-2 py-2 text-right text-text-main">{fmt(d.exits)}</td></tr>)}</tbody>
     </table>
    </div>
   </section>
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
