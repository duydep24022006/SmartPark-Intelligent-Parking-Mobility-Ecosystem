"use client";

// SRS Traceability: U01-U04 (Go Mobile Auth)
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertBanner } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";
import { requestPasswordEmailOtp } from "../api/email-otp";
import { pendingPasswordLogin, useOtpFlow } from "../components/OtpFlowProvider";
import { validEmail } from "../components/IdentityFormShell";

export default function GoLoginPage({ strictLogin = false }: { strictLogin?: boolean }) {
  const router = useRouter();
  const { loginWithCredentials } = useGo();
  const { setFlow } = useOtpFlow();
  const inFlight = useRef(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    if (strictLogin) {
      if (!validEmail(identifier)) { setError("Vui lòng nhập email hợp lệ."); return; }
      if (!password.trim() || new TextEncoder().encode(password).length > 72) {
        setError("Vui lòng nhập mật khẩu hợp lệ (tối đa 72 byte UTF-8)."); return;
      }
      const email = identifier.trim().toLowerCase();
      inFlight.current = true; setSubmitting(true); setError(null); setFlow(null);
      try {
        const result = await requestPasswordEmailOtp(email, password);
        if (!active.current) return;
        if (!result.ok) { setError(result.message); return; }
        setFlow(pendingPasswordLogin(email, password, result.challenge));
        setPassword("");
        router.push("/login/verify");
      } finally {
        inFlight.current = false; if (active.current) setSubmitting(false);
      }
      return;
    }
    if (!identifier.trim()) {
      setError("Vui lòng nhập email hoặc số điện thoại.");
      return;
    }
    if (password.length < 6) {
      setError("Mật khẩu phải có ít nhất 6 ký tự.");
      return;
    }
    setError(null);
    setSubmitting(true);
    const res = await loginWithCredentials({ identifier, password });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    router.push("/");
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-[430px] flex-col justify-center bg-surface-bg p-6">
      <main className="flex flex-col gap-5 rounded-2xl border border-border-default bg-surface p-6 shadow-sm">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/smartpark-logo.png"
            alt="SmartPark"
            className="h-10 w-10 rounded-lg object-contain ring-1 ring-border-default"
          />
          <div>
            <h1 className="font-title text-card-title text-primary-navy">SmartPark Go</h1>
            <p className="text-label-sm text-text-secondary">{strictLogin ? "Bước 1/2 · Email và mật khẩu, sau đó xác minh mã email." : "Đăng nhập tài khoản tài xế (xác thực thật)"}</p>
          </div>
        </div>

        {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold">{strictLogin ? "Email" : "Email hoặc Số điện thoại"}</span>
            <input
              type={strictLogin ? "email" : "text"}
              value={identifier}
              disabled={strictLogin && submitting}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder={strictLogin ? "Email đã xác minh" : "Email hoặc số điện thoại"}
              autoComplete="username"
              className="min-h-[48px] rounded-lg border border-border-strong px-3.5"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold">Mật khẩu</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              disabled={strictLogin && submitting}
              onChange={(e) => setPassword(e.target.value)}
              className="min-h-[48px] rounded-lg border border-border-strong px-3.5"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[48px] rounded-xl bg-primary-navy font-label text-label-md text-white hover:bg-primary-navy-hover disabled:opacity-60"
          >
            {submitting ? "Đang xác thực..." : strictLogin ? "Tiếp tục xác minh email" : "Đăng nhập SmartPark Go"}
          </button>
        </form>
        <div className="flex flex-col gap-2 border-t border-border-default pt-3">
          {strictLogin ? <p className="text-xs text-text-secondary">Dùng email đã xác minh. Nếu yêu cầu hợp lệ và đủ điều kiện, hệ thống sẽ gửi mã xác thực.</p> : <Link href="/login/otp" className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-strong px-3 font-label text-label-sm text-primary-navy">Đăng nhập bằng mã email</Link>}
          <div className="flex flex-wrap justify-between gap-2">
            <Link href="/register" className="inline-flex min-h-[44px] items-center font-label text-label-sm text-action-blue">Đăng ký tài khoản</Link>
            <Link href="/forgot-password" className="inline-flex min-h-[44px] items-center font-label text-label-sm text-action-blue">Quên mật khẩu?</Link>
          </div>
        </div>
      </main>
    </div>
  );
}
