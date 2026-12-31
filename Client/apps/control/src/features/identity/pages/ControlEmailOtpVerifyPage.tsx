"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useControlRole } from "@/providers/RoleContext";
import { requestControlEmailOtp } from "../api/email-otp";
import { makePending, useControlOtpFlow } from "../components/ControlOtpFlowProvider";
import ControlOtpShell, { INPUT, PRIMARY, SECONDARY, OtpMessage } from "../components/ControlOtpShell";

export default function ControlEmailOtpVerifyPage() {
  const router = useRouter();
  const { enabled, pending, setPending } = useControlOtpFlow();
  const { loginWithEmailOtp } = useControlRole();
  const [now, setNow] = useState(Date.now);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const active = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { active.current = true; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => { active.current = false; window.clearInterval(timer); inFlight.current?.abort(); }; }, []);
  useEffect(() => { if (pending) input.current?.focus(); }, [pending]);
  const remaining = pending ? Math.max(0, Math.ceil((pending.expiresAt - now) / 1000)) : 0;
  const cooldown = pending ? Math.max(0, Math.ceil((pending.resendAt - now) / 1000)) : 0;
  const validCode = /^\d{6}$/.test(code);

  async function act(action: "resend" | "verify") {
    if (!enabled || !pending || inFlight.current) return;
    if (action === "resend" && pending.resendAt > Date.now()) return;
    if (action === "verify" && (pending.expiresAt <= Date.now() || !validCode)) return;
    const controller = new AbortController();
    inFlight.current = controller; setBusy(true); setError(""); setMessage("");
    const current = () => active.current && !controller.signal.aborted;
    try {
      if (action === "resend") {
        setCode("");
        const credentials = { email: pending.email, password: pending.password };
        const res = await requestControlEmailOtp(credentials, controller.signal);
        if (!current()) return;
        if (!res.ok) { setError(res.message); return; }
        setPending(makePending(credentials, res.challenge)); setNow(Date.now());
        setMessage("Yêu cầu mã mới đã được tiếp nhận. Kiểm tra hộp thư nếu đủ điều kiện.");
      } else {
        const res = await loginWithEmailOtp({ email: pending.email, password: pending.password, challengeId: pending.challengeId, code }, controller.signal);
        if (!current()) return;
        setCode("");
        if (!res.ok) { setError(res.message); return; }
        setPending(null);
        router.replace(res.role === "SYS_ACCOUNTANT" ? "/finance" : res.role === "SYS_SUPPORT" ? "/support" : "/");
      }
    } finally { inFlight.current = null; if (active.current) setBusy(false); }
  }
  function restart() { inFlight.current?.abort(); setCode(""); setPending(null); }
  function submit(e: FormEvent) { e.preventDefault(); void act("verify"); }
  return <ControlOtpShell title="Xác minh đăng nhập" subtitle="Bước 2/2 · Mã xác thực gồm 6 chữ số.">
    {!enabled || !pending ? <>
      <OtpMessage message="Không còn yêu cầu xác thực trong phiên này. Vui lòng bắt đầu lại." />
      <Link href="/login" className={SECONDARY} onClick={restart}>Bắt đầu lại</Link>
    </> : <>
      <p className="break-all text-body-sm text-text-secondary">Yêu cầu cho <strong>{pending.email}</strong>. Kiểm tra hộp thư nếu đủ điều kiện nhận mã.</p>
      {error && <OtpMessage error message={error} />}
      {message && <OtpMessage message={message} />}
      <p className="text-body-sm text-text-secondary">{remaining > 0 ? `Thời gian còn lại: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}` : "Mã đã hết hạn."}</p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3 disabled:opacity-70">
          <label className="flex flex-col gap-2 font-label text-label-md">Mã xác thực<input ref={input} className={INPUT + " text-center font-mono tracking-widest"} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} /></label>
          <button type="submit" className={PRIMARY} disabled={!validCode || remaining === 0}>{busy ? "Đang xác thực…" : "Xác minh mã"}</button>
        </fieldset>
      </form>
      <button type="button" className={SECONDARY} disabled={busy || cooldown > 0} onClick={() => void act("resend")}>{cooldown ? `Gửi lại sau ${cooldown}s` : "Yêu cầu mã mới"}</button>
      <Link href="/login" className={SECONDARY} onClick={restart}>Đổi email / Bắt đầu lại</Link>
    </>}
  </ControlOtpShell>;
}
