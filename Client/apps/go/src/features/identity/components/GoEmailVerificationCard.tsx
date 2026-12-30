"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useGo } from "@/providers/GoContext";
import { isOtpChallenge, type EmailOtpStatus } from "../api/email-otp";
import { ENROLLMENT_VERIFY_ROUTE, pendingEnrollment, useOtpFlow } from "./OtpFlowProvider";
import { FormMessage, INPUT, PRIMARY, SECONDARY } from "./IdentityFormShell";

export function GoEmailVerificationCard() {
  const router=useRouter();
  const {backendConnected,userSmartId,getEmailOtpStatusLive,requestEmailEnrollmentLive}=useGo();
  const {setEnrollment}=useOtpFlow();
  const [status,setStatus]=useState<EmailOtpStatus | null>(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const [password,setPassword]=useState("");
  const [busy,setBusy]=useState(false);
  const active=useRef(false), inFlight=useRef(false), loadId=useRef(0);
  const known=backendConnected && Boolean(userSmartId && userSmartId!=="—" && userSmartId!=="-");
  const load=useCallback(async()=>{
    const id=++loadId.current;setLoading(true);setStatus(null);setError("");
    if(!known){setLoading(false);setError("Chưa xác nhận phiên đăng nhập.");return;}
    const res=await getEmailOtpStatusLive(userSmartId);
    if(!active.current || id!==loadId.current)return;
    setLoading(false);
    if(!res.ok || typeof res.data?.verified!=="boolean" || typeof res.data.email!=="string") {setError("Chưa thể tải trạng thái xác minh email.");return;}
    setStatus(res.data);
  },[known,userSmartId,getEmailOtpStatusLive]);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  useEffect(()=>{setPassword("");void load();},[load]);
  async function submit(e:FormEvent){
    e.preventDefault();if(inFlight.current || !known || !status?.email || status.verified || !password)return;
    const scope=loadId.current;inFlight.current=true;setBusy(true);setError("");
    try{
      const res=await requestEmailEnrollmentLive(userSmartId,password);
      if(!active.current || scope!==loadId.current)return;
      if(!res.ok || res.status!==202 || !isOtpChallenge(res.data)){setError(res.status===429?"Có quá nhiều yêu cầu. Vui lòng thử lại sau.":"Không thể yêu cầu mã. Kiểm tra mật khẩu hoặc thử lại sau.");return;}
      setEnrollment(pendingEnrollment(userSmartId,status.email,password,res.data));setPassword("");router.push(ENROLLMENT_VERIFY_ROUTE);
    }finally{inFlight.current=false;if(active.current)setBusy(false);}
  }
  return <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
    <h2 className="font-title text-card-title">Xác minh email</h2>
    <p className="text-body-sm text-text-secondary">Dùng email đã xác minh để đăng nhập bằng mã hoặc đặt lại mật khẩu.</p>
    {error && <FormMessage error message={error}/>}
    {loading ? <p role="status" className="text-body-sm text-text-secondary">Đang tải trạng thái…</p> : !status ? <button type="button" className={SECONDARY} onClick={()=>void load()}>Tải lại trạng thái email</button> : <>
      <p className="break-all text-body-sm">Email tài khoản: <strong>{status.email || "Chưa có email"}</strong></p>
      {status.verified ? <p role="status" className="text-body-sm font-semibold text-success">Email đã xác minh</p> : !status.email ? <p className="text-body-sm text-text-secondary">Chưa có email để xác minh. Liên hệ hỗ trợ để cập nhật tài khoản.</p> : <>
        <p className="text-body-sm font-semibold text-warning-text">Email chưa xác minh</p>
        <form onSubmit={submit} className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm font-semibold">Mật khẩu hiện tại để xác minh email<input className={INPUT} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required disabled={busy}/></label>
          <button type="submit" className={PRIMARY} disabled={!password || busy || !known}>{busy?"Đang yêu cầu mã…":"Yêu cầu mã xác minh email"}</button>
        </form>
      </>}
    </>}
  </section>;
}
