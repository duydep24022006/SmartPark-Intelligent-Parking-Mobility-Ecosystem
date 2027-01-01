"use client";

import { useEffect, useRef, useState } from "react";
import { formatVnd, type ApiResult } from "@smartpark/ui";
import type { WalkInBaseEstimate } from "../api/walk-in-base-estimate";

type View = {data: WalkInBaseEstimate; deadline: number};

export function WalkInBaseEstimatePanel({read}: {read: () => Promise<ApiResult<WalkInBaseEstimate>>}) {
  const [view,setView]=useState<View|null>(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
  const [tick,setTick]=useState(0);
  const mounted=useRef(true),pending=useRef(false);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;pending.current=false;};
  },[]);
  useEffect(()=>{
    if(!view)return;
    const timer=window.setInterval(()=>{
      const now=performance.now();setTick(now);
      if(now>=view.deadline||Date.now()>=Date.parse(view.data.expiresAt)){
        setView(null);setNotice("Tính thử đã hết hạn. Kiểm tra lại nếu cần.");
      }
    },250);
    return ()=>window.clearInterval(timer);
  },[view]);

  async function estimate(){
    if(pending.current)return;
    pending.current=true;setBusy(true);setView(null);setNotice("");
    const started=performance.now();
    try{
      const result=await read();
      if(!mounted.current)return;
      if(!result.ok||!result.data){setNotice("Chưa xác nhận được biểu phí cơ sở cho phiên này.");return;}
      const elapsed=performance.now()-started;
      const remaining=Math.min(300000-elapsed,Date.parse(result.data.expiresAt)-Date.now());
      if(remaining<=0){setNotice("Tính thử đã hết hạn. Kiểm tra lại nếu cần.");return;}
      const now=performance.now();
      setTick(now);setView({data:result.data,deadline:now+remaining});
    }catch{
      if(mounted.current)setNotice("Chưa xác nhận được biểu phí cơ sở cho phiên này.");
    }finally{
      if(mounted.current){pending.current=false;setBusy(false);}
    }
  }

  return <section aria-label="Tính thử biểu phí cơ sở" className="flex min-w-0 flex-col gap-2 rounded-lg border border-border-default bg-surface p-3 text-sm">
    <h3 className="font-semibold text-primary-navy">Tính thử biểu phí cơ sở</h3>
    <p className="text-text-secondary">Theo biểu phí của bãi đã ghim khi vào. Chưa tính đầy đủ quyền lợi, ưu đãi hoặc khoản khác; không phải số tiền được thu, không xác nhận xe ra.</p>
    {view && view.deadline>tick && <div role="status" className="rounded-md bg-surface-bg p-2">
      <p className="font-semibold">Cơ sở tạm tính: {formatVnd(view.data.baseAmountVnd)}</p>
      <p>Biểu phí v{view.data.tariffVersion}: {formatVnd(view.data.blockPriceVnd)} / {view.data.blockMinutes} phút</p>
      {view.data.baseAmountVnd===0 && <p>Giá trị cơ sở bằng 0 chưa phải xác nhận miễn phí.</p>}
      <p>Hiệu lực hiển thị còn {Math.max(0,Math.ceil((view.deadline-tick)/1000))} giây.</p>
    </div>}
    {notice&&<p role="alert">{notice}</p>}
    <button type="button" disabled={busy} onClick={()=>void estimate()}
      className="min-h-11 rounded-md border border-border-strong px-3 font-semibold text-action-blue disabled:opacity-50">
      {busy?"Đang kiểm tra…":view?"Kiểm tra lại biểu phí cơ sở":"Kiểm tra biểu phí cơ sở"}
    </button>
  </section>;
}
