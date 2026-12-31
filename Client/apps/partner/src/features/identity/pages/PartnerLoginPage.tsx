"use client";

// SRS Traceability: A00 (Partner Auth & Facility Select — Strict Per-Lot Tenant Isolation)
import { useState, useEffect, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { AlertBanner } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";

import { usePartnerOtpFlow, makePendingPartnerOtp } from "../PartnerOtpFlow";
import { requestPartnerOtp, partnerOtpError } from "../partner-otp-api";

const IS_DEV = process.env.NODE_ENV === "development";

const DEMO_LOT_ACCOUNTS = IS_DEV
  ? [
      { email: "owner.alpha@smartpark.local", label: "Chủ bãi Nguyễn Văn Hùng — CHỈ bãi SmartPark Cầu Giấy" },
      { email: "manager.alpha@smartpark.local", label: "Quản lý Đỗ Quang Huy — CHỈ bãi SmartPark Cầu Giấy" },
      { email: "guard.alpha@smartpark.local", label: "Bảo vệ Vũ Văn Dũng — CHỈ bãi SmartPark Cầu Giấy" },
      { email: "owner.beta@smartpark.local", label: "Chủ bãi Lê Thị Mai — CHỈ bãi Chung cư Mini An Phát" },
      { email: "guard.beta@smartpark.local", label: "Bảo vệ Bùi Hữu Phước — CHỈ bãi Chung cư Mini An Phát" },
      { email: "owner.horizon@smartpark.local", label: "Chủ bãi Trịnh Quốc Bảo — CHỈ Hầm B1 Tòa nhà Horizon" },
      { email: "owner.nghiado@smartpark.local", label: "Chủ bãi Phan Thị Hương — CHỈ Bãi Công viên Nghĩa Đô" },
      { email: "owner.sunrise@smartpark.local", label: "Chủ bãi Ngô Thành Công — CHỈ Khu Cư dân Sunrise Garden" },
      { email: "owner.ngo68@smartpark.local", label: "Chủ bãi Đặng Văn Long — CHỈ Nhà xe Hộ gia đình Ngõ 68" },
    ]
  : [];

export default function PartnerLoginPage() {
  const router = useRouter();
  const { loginWithCredentials } = usePartner();
  const {enabled, setPending} = usePartnerOtpFlow();
  const [legacy, setLegacy] = useState(false);
  const otpMode = enabled && !legacy;
  const controller = useRef<AbortController | null>(null);
  useEffect(() => { setPending(null); return () => controller.current?.abort(); }, [setPending]);
  const [identifier, setIdentifier] = useState(IS_DEV && !enabled ? (DEMO_LOT_ACCOUNTS[0]?.email ?? "") : "");
  const [password, setPassword] = useState(IS_DEV && !enabled ? "SmartPark@2026" : "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!identifier.trim()) {
      setError("Vui lòng nhập email hoặc số điện thoại tài khoản bãi xe.");
      return;
    }
    if (password.trim().length < 6) {
      setError("Mật khẩu cần tối thiểu 6 ký tự.");
      return;
    }
    setError(null);
    setSubmitting(true);
    if (otpMode) {
      const email = identifier.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
        setSubmitting(false); setError("Vui lòng nhập địa chỉ email hợp lệ."); return;
      }
      const request = new AbortController(); controller.current = request;
      const result = await requestPartnerOtp(email, password, request.signal);
      if (request.signal.aborted) return;
      setSubmitting(false);
      if (!result.ok || !result.data) { setError(partnerOtpError(result.status, "request")); return; }
      setPending(makePendingPartnerOtp(email, password, result.data)); setPassword(""); router.push("/login/verify"); return;
    }
    const res = await loginWithCredentials({ identifier: identifier.trim(), password });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    router.push("/");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface-bg p-6">
      <main className="flex w-full max-w-md flex-col gap-6 rounded-2xl border border-border-default bg-surface p-8 shadow-sm">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/smartpark-logo.png"
            alt="SmartPark"
            className="h-10 w-10 rounded-lg object-contain ring-1 ring-border-default"
          />
          <div>
            <div className="font-title text-card-title text-primary-navy">SmartPark Partner</div>
            <div className="text-label-sm text-text-secondary">Đăng nhập theo phân quyền từng bãi xe</div>
          </div>
        </div>

        {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}

        {enabled ? <div className="flex flex-col gap-2"><p className="text-sm text-text-secondary">{otpMode ? "Đăng nhập bảo mật · Bước 1/2: Nhập email và mật khẩu" : "Chế độ tài khoản demo chưa cấu hình OTP; tài khoản bắt buộc OTP không thể dùng chế độ này."}</p><button type="button" disabled={submitting} className="text-left text-sm text-primary-navy underline" onClick={() => { setLegacy(!legacy); setIdentifier(""); setPassword(""); setError(null); }}>{otpMode ? "Tài khoản demo chưa cấu hình OTP" : "Sử dụng email và OTP"}</button></div> : null}
        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          {IS_DEV && !enabled && DEMO_LOT_ACCOUNTS.length > 0 ? (
            <label className="flex flex-col gap-2">
              <span className="font-label text-label-md">Chọn nhanh tài khoản theo bãi (Dev)</span>
              <select
                value={DEMO_LOT_ACCOUNTS.some((a) => a.email === identifier) ? identifier : ""}
                onChange={(e) => {
                  if (e.target.value) setIdentifier(e.target.value);
                }}
                className="min-h-[48px] rounded-md border border-border-strong bg-surface px-3 text-body-sm"
              >
                {DEMO_LOT_ACCOUNTS.map((acc) => (
                  <option key={acc.email} value={acc.email}>
                    {acc.label}
                  </option>
                ))}
                <option value="">Tự nhập email tài khoản khác...</option>
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-2">
            <span className="font-label text-label-md">{otpMode ? "Email" : "Email / Số điện thoại"}</span>
            <input
              type={otpMode ? "email" : "text"} autoComplete="username" disabled={submitting}
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              className="min-h-[48px] rounded-md border border-border-strong px-4 text-body-md"
            />
          </label>
          <label className="flex flex-col gap-2">
            <span className="font-label text-label-md">Mật khẩu</span>
            <input
              type="password" autoComplete="current-password" disabled={submitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Nhập mật khẩu"
              className="min-h-[48px] rounded-md border border-border-strong px-4 text-body-md"
            />
          </label>
          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[48px] items-center justify-center gap-2 rounded-md bg-primary-navy px-5 font-label text-label-lg text-white hover:bg-primary-navy-hover disabled:opacity-60"
          >
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            <span>{submitting ? "Đang xác thực..." : otpMode ? "Tiếp tục xác thực email" : "Đăng nhập Partner"}</span>
          </button>
        </form>

        <p className="text-xs text-text-secondary">
          Mỗi tài khoản chỉ nhìn thấy và điều khiển đúng các bãi xe được cấp quyền; mọi truy cập ngoài phạm vi bãi xe
          được cấp đều bị hệ thống từ chối tự động.
        </p>
      </main>
    </div>
  );
}
