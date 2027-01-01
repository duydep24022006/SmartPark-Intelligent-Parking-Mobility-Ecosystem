"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { completeEmailOtp, completePasswordEmailOtp, OTP_ROUTES, requestEmailOtp, requestPasswordEmailOtp, type OtpPurpose } from "../api/email-otp";
import { pendingOtp, pendingPasswordLogin, useOtpFlow } from "../components/OtpFlowProvider";
import { FormMessage, IdentityFormShell, INPUT, PRIMARY, SECONDARY, PASSWORD_HINT, validPassword } from "../components/IdentityFormShell";

const TITLES: Record<OtpPurpose, string> = { REGISTRATION: "Xác minh đăng ký", PASSWORD_RESET: "Xác minh đặt lại mật khẩu", LOGIN: "Xác minh đăng nhập" };
export default function GoOtpVerifyPage({ purpose, strictLogin = false }: { purpose: OtpPurpose; strictLogin?: boolean }) {
  const { flow, setFlow } = useOtpFlow();
  const strict = purpose === "LOGIN" && strictLogin;
  const pending = flow?.purpose === purpose && (purpose !== "LOGIN" || strict === Boolean(flow.loginPassword)) ? flow : null;
  const startRoute = strict ? "/login" : OTP_ROUTES[purpose].start;
  useEffect(() => {
    if (flow?.purpose === "LOGIN" && purpose === "LOGIN" && strict !== Boolean(flow.loginPassword)) setFlow(null);
  }, [flow, purpose, setFlow, strict]);
  const [now, setNow] = useState(Date.now);
  const [code, setCode] = useState("");
  const [passwordStep, setPasswordStep] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [message, setMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const timer = window.setInterval(()=>setNow(Date.now()),1000); return ()=>window.clearInterval(timer); }, []);
  const remaining = pending ? Math.max(0,Math.ceil((pending.expiresAt-now)/1000)) : 0;
  const resendRemaining = pending ? Math.max(0,Math.ceil((pending.resendAt-now)/1000)) : 0;
  const canUseCode = pending && pending.expiresAt > now;
  const validCode = /^\d{6}$/.test(code);
  // After expiry the strict password proof is discarded; restart with explicit
  // credentials instead of retaining the password indefinitely for resends.
  useEffect(() => {
    if (strict && pending && pending.expiresAt <= now) {
      setFlow(null); setCode(""); setError("Mã đã hết hạn. Vui lòng bắt đầu lại đăng nhập.");
    }
  }, [strict, pending, now, setFlow]);
  async function resend() {
    if (!pending || pending.resendAt > Date.now() || inFlight.current || (strict && (pending.expiresAt <= Date.now() || !pending.loginPassword))) return;
    inFlight.current = true; setBusy(true); setError(""); setMessage(""); setCode(""); setPasswordStep(false); setNewPassword(""); setConfirm("");
    try {
      if (strict && pending.loginPassword) {
        const res = await requestPasswordEmailOtp(pending.email, pending.loginPassword);
        if (!active.current || pending.expiresAt <= Date.now()) return;
        if (!res.ok) { setError(res.message); return; }
        setFlow(pendingPasswordLogin(pending.email, pending.loginPassword, res.challenge));
      } else {
        const res = await requestEmailOtp(pending.email,purpose,pending.registration);
        if (!active.current) return;
        if (!res.ok) { setError(res.message); if (res.restartRegistration) setFlow(null); return; }
        setFlow(pendingOtp(purpose,pending.email,res.challenge,pending.registration));
      }
      setNow(Date.now());
      setMessage("Yêu cầu mã mới đã được tiếp nhận. Kiểm tra hộp thư nếu đủ điều kiện nhận mã.");
    } finally { inFlight.current=false; if (active.current) setBusy(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); if (!pending || inFlight.current) return;
    if (pending.expiresAt <= Date.now()) { setError("Mã đã hết hạn. Vui lòng yêu cầu mã mới."); return; }
    if (!validCode) { setError("Nhập đủ 6 chữ số." ); return; }
    if (purpose === "PASSWORD_RESET" && !passwordStep) { setPasswordStep(true); setError(""); return; }
    if (purpose === "PASSWORD_RESET" && (!validPassword(newPassword) || newPassword !== confirm)) { setError(!validPassword(newPassword) ? PASSWORD_HINT : "Hai mật khẩu không khớp."); return; }
    inFlight.current=true; setBusy(true); setError(""); setMessage("");
    try {
      const result = strict
        ? pending.loginPassword
          ? await completePasswordEmailOtp({challengeId:pending.challengeId,email:pending.email,password:pending.loginPassword,code})
          : {ok:false,message:"Vui lòng bắt đầu lại đăng nhập."}
        : await completeEmailOtp({purpose,challengeId:pending.challengeId,email:pending.email,code,registration:pending.registration,newPassword});
      if (!active.current) return;
      if (!result.ok) { setError(result.message); if ("restartRegistration" in result && result.restartRegistration) setFlow(null); setCode(""); setPasswordStep(false); setNewPassword(""); setConfirm(""); return; }
      setSuccess(result.message); setFlow(null); setCode(""); setNewPassword(""); setConfirm("");
      if (purpose === "LOGIN") window.location.assign("/"); // Existing HttpOnly cookie refresh adopts the session.
    } finally { inFlight.current=false; if (active.current) setBusy(false); }
  }
  useEffect(()=>{ if(pending && !passwordStep) inputRef.current?.focus(); },[pending,passwordStep]);
  return <IdentityFormShell title={TITLES[purpose]} subtitle="Bước 2/2 · Mã xác thực gồm 6 chữ số.">
    {success ? <><FormMessage message={success}/><Link href="/login" className={SECONDARY}>Đăng nhập</Link></> : !pending ? <>{error && <FormMessage error message={error}/>}<FormMessage message="Không còn yêu cầu xác thực trong phiên này. Vui lòng bắt đầu lại."/><Link href={startRoute} className={SECONDARY}>Bắt đầu lại</Link></> : <>
      <p className="break-all text-body-sm text-text-secondary">Yêu cầu cho email <strong className="text-text-main">{pending.email}</strong>. Kiểm tra hộp thư nếu đủ điều kiện nhận mã.</p>
      {error && <FormMessage error message={error}/>} {message && <FormMessage message={message}/>}
      <p className="text-sm text-text-secondary">{remaining > 0 ? `Thời gian còn lại: ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,"0")}` : "Mã đã hết hạn."}</p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <fieldset disabled={busy} className="min-w-0 flex flex-col gap-3 disabled:opacity-70">
          {!passwordStep ? <label className="flex flex-col gap-1 text-sm font-semibold">Mã xác thực<input ref={inputRef} className={`${INPUT} font-mono tracking-[0.25em]`} type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} required/></label> : <>
            <p className="text-xs text-text-secondary">Mã đã nhập sẽ được kiểm tra khi xác nhận mật khẩu mới.</p>
            <label className="flex flex-col gap-1 text-sm font-semibold">Mật khẩu mới<input className={INPUT} type="password" autoComplete="new-password" autoFocus value={newPassword} onChange={e=>setNewPassword(e.target.value)} aria-describedby="reset-password-rule" required/></label>
            <p id="reset-password-rule" className="text-xs text-text-secondary">{PASSWORD_HINT}</p>
            <label className="flex flex-col gap-1 text-sm font-semibold">Nhập lại mật khẩu mới<input className={INPUT} type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
          </>}
          <button type="submit" className={PRIMARY} disabled={busy || !canUseCode || !validCode}>{busy ? "Đang xác thực…" : purpose === "PASSWORD_RESET" && !passwordStep ? "Tiếp tục đặt mật khẩu" : purpose === "PASSWORD_RESET" ? "Đặt lại mật khẩu" : "Xác minh mã"}</button>
        </fieldset>
      </form>
      <div className="flex flex-col gap-2">
        <button type="button" className={SECONDARY} disabled={busy || resendRemaining > 0} onClick={()=>void resend()}>{resendRemaining > 0 ? `Gửi lại sau ${resendRemaining}s` : "Yêu cầu mã mới"}</button>
        <Link href={startRoute} onClick={()=>setFlow(null)} className={SECONDARY}>Đổi email / Bắt đầu lại</Link>
      </div>
    </>}
  </IdentityFormShell>;
}
