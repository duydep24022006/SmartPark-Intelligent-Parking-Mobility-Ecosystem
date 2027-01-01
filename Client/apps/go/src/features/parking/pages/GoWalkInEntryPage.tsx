"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {GoShell} from "@/components/GoShell";
import {useGo} from "@/providers/GoContext";
import {walkInEntryUiEnabled,type WalkInQrResult} from "../api/walk-in-entry";

const RealQrCode=dynamic(()=>import("@smartpark/ui").then(m=>m.RealQrCode),{ssr:false});
export default function GoWalkInEntryPage(){
  const {backendConnected,userSmartId,publicLots,publicLotsStatus,reloadPublicLots,walkInAuthRevision,walkInDriver,issueWalkInEntryQrLive}=useGo();
  const [lotId,setLotId]=useState("");
  const [qr,setQr]=useState<{scope:string;data:WalkInQrResult;deadline:number}|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[clock,setClock]=useState(0);
  const generation=useRef(0),pending=useRef(false);
  const eligible=walkInEntryUiEnabled&&backendConnected&&walkInDriver&&userSmartId!=="-"&&publicLotsStatus==="ready";
  const lots=publicLots.filter(l=>l.status==="ACTIVE" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(l.id));
  const selected=lots.find(l=>l.id===lotId);
  const scope=JSON.stringify([walkInAuthRevision,userSmartId,lotId,eligible,Boolean(selected)]);
  const live=useRef(scope);live.current=scope;
  useEffect(()=>{
    generation.current++;pending.current=false;setBusy(false);setQr(null);setNotice("");
    return()=>{generation.current++;pending.current=false;};
  },[scope]);
  useEffect(()=>{
    if(!qr)return;
    const timer=window.setInterval(()=>{
      const now=performance.now();setClock(now);
      if(now>=qr.deadline)setQr(null);
    },200);
    return()=>window.clearInterval(timer);
  },[qr]);
  async function issue(){
    if(!eligible||!selected||pending.current)return;
    const revision=++generation.current,key=scope,start=performance.now();
    pending.current=true;setBusy(true);setQr(null);setNotice("");
    try{
      const r=await issueWalkInEntryQrLive(lotId,userSmartId);
      if(revision!==generation.current||live.current!==key)return;
      if(!r.ok){setNotice(r.errorMessage??"Chưa cấp được mã vào bãi. Kiểm tra kết nối hoặc đăng nhập.");return;}
      const now=performance.now(),data=r.data;
      if(!data)return setNotice("Chưa nhận được mã hợp lệ.");
      const ttl=Date.parse(data.expiresAt)-Date.parse(data.issuedAt);
      const remaining=Math.min(ttl-(now-start),Date.parse(data.expiresAt)-Date.now());
      if(remaining<=0){setNotice("Mã đã hết hạn. Vui lòng cấp lại.");return;}
      setClock(now);setQr({scope:key,data,deadline:now+remaining});
    }catch{if(revision===generation.current&&live.current===key)setNotice("Chưa cấp được mã. Thử lại khi có kết nối.");}
    finally{if(revision===generation.current&&live.current===key){pending.current=false;setBusy(false);}}
  }
  const visible=qr?.scope===scope&&eligible&&qr.deadline>clock?qr:null;
  return <GoShell headerTitle="Mã QR vào bãi">
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-4">
      <Link href="/smartpass" className="min-h-11 self-start text-sm font-semibold text-action-blue">← Quay về SmartPass</Link>
      {!walkInEntryUiEnabled?<p role="status" className="rounded-xl border p-4">Tính năng chưa được bật.</p>:<>
        <section className="rounded-xl border border-border-default bg-surface p-4">
          <h2 className="font-semibold text-primary-navy">1. Chọn đúng bãi xe</h2>
          <label className="mt-2 block text-sm">Bãi xe bạn đang đến
            <select aria-label="Bãi xe vào" className="mt-1 min-h-11 w-full rounded-md border border-border-strong bg-surface px-2" value={lotId}
              disabled={!eligible||busy} onChange={e=>{generation.current++;pending.current=false;setQr(null);setBusy(false);setLotId(e.target.value);}}>
              <option value="">Chọn bãi</option>{lots.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          {selected&&<p className="mt-2 break-words text-sm text-text-secondary">{selected.address}</p>}
          {publicLotsStatus==="error"&&<button type="button" onClick={()=>void reloadPublicLots()} className="min-h-11 text-sm underline">Tải lại danh sách bãi</button>}
          {!backendConnected&&<p role="status" className="mt-2 text-sm text-warning-text">Cần đăng nhập và có kết nối để cấp mã.</p>}{backendConnected&&!walkInDriver&&<p role="status" className="mt-2 text-sm text-warning-text">Mã vào bãi cần tài khoản tài xế đã được xác minh.</p>}
        </section>
        <section className="flex flex-col items-center gap-3 rounded-xl border border-border-default bg-surface p-4 text-center">
          <h2 className="font-semibold text-primary-navy">2. Đưa mã cho nhân viên cổng vào</h2>
          <p className="text-sm text-text-secondary">Mã xác minh người dùng, không phải biển số xe. Bạn có thể đi xe khác; nhân viên sẽ kiểm tra xe thực tế.</p>
          <div className="flex h-52 w-52 max-w-full items-center justify-center rounded-xl border bg-white p-2">
            {visible?<RealQrCode value={visible.data.qrToken} size={192} alt="Mã QR vào bãi dùng một lần"/>:
              <p role="status" className="text-sm text-text-secondary">{busy?"Đang cấp mã…":"Chưa có mã còn hiệu lực"}</p>}
          </div>
          {visible&&<p role="status" className="font-mono text-sm">Còn {Math.max(0,Math.ceil((visible.deadline-clock)/1000))} giây</p>}
          {notice&&<p role="alert" className="text-sm text-warning-text">{notice}</p>}
          <button type="button" onClick={()=>void issue()} disabled={!eligible||!selected||busy}
            className="min-h-11 rounded-md bg-primary-navy px-5 font-semibold text-white disabled:opacity-50">{busy?"Đang cấp…":visible?"Cấp lại mã":"Cấp mã vào bãi"}</button>
          <p className="text-xs text-text-secondary">Mã chỉ dùng một lần. Không phải mã ra bãi, không xác nhận đã vào hoặc đã thanh toán.</p>
        </section>
      </>}
    </div>
  </GoShell>;
}
