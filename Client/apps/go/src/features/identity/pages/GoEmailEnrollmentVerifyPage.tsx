"use client";
import Link from "next/link";
import { useEffect,useRef,useState,type FormEvent } from "react";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { isOtpChallenge } from "../api/email-otp";
import { pendingEnrollment,useOtpFlow } from "../components/OtpFlowProvider";
import { FormMessage,INPUT,PRIMARY,SECONDARY } from "../components/IdentityFormShell";

export default function GoEmailEnrollmentVerifyPage(){
  const {backendConnected,userSmartId,requestEmailEnrollmentLive,completeEmailEnrollmentLive}=useGo();
  const {enrollment,setEnrollment}=useOtpFlow();
  const pending=backendConnected && enrollment?.smartId===userSmartId ? enrollment : null;
  const [now,setNow]=useState(Date.now),[code,setCode]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState(""),[success,setSuccess]=useState(false);
  const active=useRef(false),inFlight=useRef(false);
  const remaining=pending ? Math.max(0,Math.ceil((pending.expiresAt-now)/1000)):0;
  const resendIn=pending ? Math.max(0,Math.ceil((pending.resendAt-now)/1000)):0;
  useEffect(()=>{active.current=true;const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>{active.current=false;window.clearInterval(timer);};},[]);
  useEffect(()=>{if(enrollment && (!backendConnected || enrollment.smartId!==userSmartId))setEnrollment(null);},[backendConnected,enrollment,userSmartId,setEnrollment]);
  async function resend(){
    if(!pending || pending.resendAt>Date.now() || inFlight.current)return;
    inFlight.current=true;setBusy(true);setCode("");setError("");setMessage("");
    try{
      const res=await requestEmailEnrollmentLive(pending.smartId,pending.currentPassword);
      if(!active.current)return;
      if(!res.ok || res.status!==202 || !isOtpChallenge(res.data)){setError("Không thể yêu cầu mã mới. Hãy thử lại sau hoặc bắt đầu lại.");return;}
      const next=pendingEnrollment(pending.smartId,pending.email,pending.currentPassword,res.data);
      setEnrollment(current=>current?.challengeId===pending.challengeId?next:current);setNow(Date.now());setMessage("Yêu cầu mã mới đã được tiếp nhận.");
    }finally{inFlight.current=false;if(active.current)setBusy(false);}
  }
  async function submit(e:FormEvent){
    e.preventDefault();if(!pending || pending.expiresAt<=Date.now() || !/^\d{6}$/.test(code) || inFlight.current)return;
    inFlight.current=true;setBusy(true);setError("");setMessage("");
    try{
      const res=await completeEmailEnrollmentLive(pending.smartId,pending.challengeId,code,pending.currentPassword);
      if(!active.current)return;
      if(!res.ok || res.status!==200 || res.data?.status!=="EMAIL_VERIFIED"){setCode("");setError("Không thể xác minh email. Kiểm tra mã hoặc bắt đầu lại.");return;}
      setEnrollment(null);setCode("");setSuccess(true);
    }finally{inFlight.current=false;if(active.current)setBusy(false);}
  }
  return <GoShell headerTitle="Xác minh email" headerSubtitle="Bước 2/2 · Nhập mã xác thực" backHref="/profile" showBottomNav={false}>
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
      {success?<><FormMessage message="Email đã được xác minh thành công."/><Link href="/profile" className={SECONDARY}>Về hồ sơ</Link></>:!pending?<><FormMessage message="Không còn yêu cầu xác minh trong phiên này. Vui lòng bắt đầu lại."/><Link href="/profile" className={SECONDARY}>Về hồ sơ</Link></>:<>
        <p className="break-all text-body-sm">Email tài khoản: <strong>{pending.email}</strong></p>
        <p className="text-xs text-text-secondary">Nhập mã gồm 6 chữ số gửi tới email đã đăng ký.</p>
        {error&&<FormMessage error message={error}/>} {message&&<FormMessage message={message}/>}
        <p className="text-sm text-text-secondary">{remaining>0?`Thời gian còn lại: ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,"0")}`:"Mã đã hết hạn."}</p>
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <label className="flex flex-col gap-1 text-sm font-semibold">Mã xác minh email<input className={`${INPUT} font-mono tracking-[0.25em]`} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} required disabled={busy}/></label>
          <button className={PRIMARY} type="submit" disabled={busy || remaining===0 || !/^\d{6}$/.test(code)}>{busy?"Đang xác minh…":"Xác minh email"}</button>
        </form>
        <button className={SECONDARY} type="button" disabled={busy || resendIn>0} onClick={()=>void resend()}>{resendIn>0?`Gửi lại sau ${resendIn}s`:"Yêu cầu mã mới"}</button>
        <Link href="/profile" className={SECONDARY} onClick={()=>setEnrollment(null)}>Hủy / Bắt đầu lại</Link>
      </>}
    </section>
  </GoShell>;
}
