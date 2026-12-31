"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertBanner } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";
import { makePendingPartnerOtp, usePartnerOtpFlow } from "../PartnerOtpFlow";
import { requestPartnerOtp, partnerOtpError } from "../partner-otp-api";

export default function PartnerOtpVerifyPage() {
  const router = useRouter();
  const {enabled, pending, setPending} = usePartnerOtpFlow();
  const {loginWithCredentials} = usePartner();
  const [code, setCode] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("Nếu thông tin hợp lệ, mã xác thực sẽ được gửi đến email đã đăng ký.");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const discard = () => { controller.current?.abort(); setPending(null); };
    window.addEventListener("pagehide", discard);
    return () => { window.clearInterval(timer); window.removeEventListener("pagehide", discard); controller.current?.abort(); };
  }, [setPending]);
  const expires = pending ? Math.max(0, Math.ceil((pending.expiresAt - now) / 1000)) : 0;
  const retry = pending ? Math.max(0, Math.ceil((pending.retryAt - now) / 1000)) : 0;
  function restart() { controller.current?.abort(); setPending(null); router.replace("/login"); }
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!enabled || !pending || busy || expires === 0 || Date.now() >= pending.expiresAt || !/^\d{6}$/.test(code)) return;
    const request = new AbortController(); controller.current = request; setBusy(true); setError(null);
    const result = await loginWithCredentials({identifier: pending.email, password: pending.password,
      otp: {challengeId: pending.challenge.challengeId, code, signal: request.signal}});
    if (request.signal.aborted) return;
    setBusy(false); setCode("");
    if (!result.ok) { setError(result.message); return; }
    setPending(null); router.replace("/");
  }
  async function resend() {
    if (!enabled || !pending || busy || retry > 0 || Date.now() < pending.retryAt) return;
    const request = new AbortController(); controller.current = request; setBusy(true); setError(null);
    const result = await requestPartnerOtp(pending.email, pending.password, request.signal);
    if (request.signal.aborted) return;
    setBusy(false); setCode("");
    if (!result.ok || !result.data) { setError(partnerOtpError(result.status, "request")); return; }
    setPending(makePendingPartnerOtp(pending.email, pending.password, result.data)); setNow(Date.now());
    setNotice("Yêu cầu mã mới đã được tiếp nhận. Nếu thông tin hợp lệ, hãy kiểm tra email.");
  }
  return <div className="flex min-h-screen items-center justify-center bg-surface-bg p-4">
    <main className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-border-default bg-surface p-6 shadow-sm sm:p-8">
      <div><p className="text-sm text-text-secondary">SmartPark Partner · Bước 2/2</p><h1 className="font-title text-2xl text-primary-navy">Xác thực email</h1></div>
      {!enabled || !pending ? <><AlertBanner tone="error">Không có yêu cầu xác thực đang hoạt động. Vui lòng đăng nhập lại.</AlertBanner><button type="button" onClick={restart} className="min-h-12 rounded-md bg-primary-navy px-4 text-white">Về đăng nhập</button></> : <>
        <p role="status" className="text-sm text-text-secondary">{notice}</p>
        <p className="break-all text-sm font-semibold">{pending.email}</p>
        {error ? <div role="alert"><AlertBanner tone="error">{error}</AlertBanner></div> : null}
        <form onSubmit={verify} className="flex flex-col gap-3">
          <label className="flex flex-col gap-2"><span className="font-label">Mã xác thực (6 chữ số)</span><input autoFocus autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} disabled={busy || !expires} onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,"").slice(0,6))} className="min-h-12 rounded-md border border-border-strong px-4 tracking-widest" /></label>
          <p className="text-sm text-text-secondary">{expires ? `Mã hết hạn sau ${Math.floor(expires / 60)}:${String(expires % 60).padStart(2,"0")}` : "Mã đã hết hạn. Hãy yêu cầu mã mới."}</p>
          <button type="submit" disabled={busy || !expires || code.length !== 6} className="min-h-12 rounded-md bg-primary-navy px-4 text-white disabled:opacity-50">{busy ? "Đang xử lý..." : "Xác thực và đăng nhập"}</button>
        </form>
        <button type="button" disabled={busy || retry > 0} onClick={resend} className="min-h-12 rounded-md border border-border-strong px-4 disabled:opacity-50">{retry ? `Gửi lại mã sau ${retry}s` : "Gửi lại mã"}</button>
        <button type="button" onClick={restart} className="min-h-12 text-primary-navy underline">Quay lại đăng nhập</button>
      </>}
    </main>
  </div>;
}