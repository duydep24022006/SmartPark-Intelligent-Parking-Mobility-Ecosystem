"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import ControlLoginPage from "./ControlLoginPage";
import { requestControlEmailOtp } from "../api/email-otp";
import { makePending, useControlOtpFlow } from "../components/ControlOtpFlowProvider";
import ControlOtpShell, { INPUT, PRIMARY, SECONDARY, OtpMessage } from "../components/ControlOtpShell";

export default function ControlEmailOtpLoginPage() {
  const router = useRouter();
  const { enabled, setPending } = useControlOtpFlow();
  const [legacy, setLegacy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef<AbortController | null>(null);
  const active = useRef(false);
  const handedOff = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; inFlight.current?.abort(); }; }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current || handedOff.current) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || password.length < 6) {
      setError("Vui lòng nhập email công vụ và mật khẩu hợp lệ."); return;
    }
    const controller = new AbortController();
    inFlight.current = controller; setBusy(true); setError("");
    const credentials = { email: email.trim(), password };
    try {
      const res = await requestControlEmailOtp(credentials, controller.signal);
      if (!active.current || controller.signal.aborted) return;
      if (!res.ok) { setError(res.message); return; }
      handedOff.current = true;
      setPending(makePending(credentials, res.challenge));
      setPassword(""); router.push("/login/verify");
    } finally {
      inFlight.current = null; if (active.current && !handedOff.current) setBusy(false);
    }
  }

  if (!enabled || legacy) return <ControlLoginPage />;
  return <ControlOtpShell title="Đăng nhập hệ thống" subtitle="Bước 1/2 · Nhập email công vụ và mật khẩu.">
    {error && <OtpMessage error message={error} />}
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-4 disabled:opacity-70">
        <label className="flex flex-col gap-2 font-label text-label-md">Email công vụ<input type="email" autoComplete="username" className={INPUT} required value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label className="flex flex-col gap-2 font-label text-label-md">Mật khẩu<input type="password" autoComplete="current-password" className={INPUT} required value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button type="submit" className={PRIMARY}>{busy ? "Đang tiếp nhận…" : "Yêu cầu mã email"}</button>
      </fieldset>
    </form>
    <p className="text-body-sm text-text-secondary">Dành cho tài khoản đã được cấu hình email xác thực. Yêu cầu được tiếp nhận không đồng nghĩa email đã được gửi.</p>
    <button type="button" disabled={busy} className={SECONDARY} onClick={() => { setPending(null); setEmail(""); setPassword(""); setError(""); setLegacy(true); }}>Dùng phương thức 2FA hiện có</button>
  </ControlOtpShell>;
}
