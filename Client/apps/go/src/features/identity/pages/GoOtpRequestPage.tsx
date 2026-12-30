"use client";

// SRS UC01 / UC03; optional Go email OTP login is user-approved.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { OTP_ROUTES, getRegistrationPolicy, requestEmailOtp, type OtpPurpose, type RegistrationDetails, type RegistrationPolicy } from "../api/email-otp";
import { pendingOtp, useOtpFlow } from "../components/OtpFlowProvider";
import { FormMessage, IdentityFormShell, INPUT, PRIMARY, PASSWORD_HINT, validEmail, validPassword } from "../components/IdentityFormShell";

const TITLES: Record<OtpPurpose, string> = { REGISTRATION: "Đăng ký tài khoản", PASSWORD_RESET: "Quên mật khẩu", LOGIN: "Đăng nhập bằng mã email" };
export default function GoOtpRequestPage({ purpose }: { purpose: OtpPurpose }) {
  const router = useRouter();
  const { setFlow } = useOtpFlow();
  const registering = purpose === "REGISTRATION";
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  const [policy, setPolicy] = useState<RegistrationPolicy | null>(null);
  const [policyStatus, setPolicyStatus] = useState<"loading" | "ready" | "error">("loading");
  async function loadPolicy() {
    setConsent(false); setPolicy(null); setPolicyStatus("loading");
    const p = await getRegistrationPolicy();
    if (!active.current) return;
    setPolicy(p); setPolicyStatus(p ? "ready" : "error");
  }
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { if (registering) { void loadPolicy(); } }, [registering]);
  async function submit(e: FormEvent) {
    e.preventDefault(); if (inFlight.current) return;
    if (!validEmail(email)) { setError("Vui lòng nhập email hợp lệ."); return; }
    let registration: RegistrationDetails | undefined;
    if (registering) {
      if (!name.trim()) { setError("Vui lòng nhập họ và tên."); return; }
      if (!validPassword(password)) { setError(PASSWORD_HINT); return; }
      if (password !== confirm) { setError("Hai mật khẩu không khớp."); return; }
      if (!consent || !policy) { setError("Bạn cần đọc và đồng ý chính sách hiện hành để đăng ký."); return; }
      registration = { fullName: name.trim(), password, consentAccepted: true, consentPolicyId: policy.policyId, consentVersion: policy.version };
    }
    inFlight.current = true; setBusy(true); setError("");
    try {
      const res = await requestEmailOtp(email.trim().toLowerCase(), purpose, registration);
      if (!active.current) return;
      if (!res.ok) { setError(res.message); if (res.restartRegistration) void loadPolicy(); return; }
      setFlow(pendingOtp(purpose, email.trim().toLowerCase(), res.challenge, registration));
      setPassword(""); setConfirm("");
      router.push(OTP_ROUTES[purpose].verify);
    } finally { inFlight.current = false; if (active.current) setBusy(false); }
  }
  return <IdentityFormShell title={TITLES[purpose]} subtitle={registering ? "Bước 1/2 · Nhập thông tin đăng ký. Xác minh bằng mã gửi tới email. Không cần số điện thoại." : "Bước 1/2 · Nhập email để yêu cầu mã xác thực."}>
    {error && <FormMessage error message={error} />}
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <fieldset disabled={busy} className="min-w-0 flex flex-col gap-3 disabled:opacity-70">
        {registering && <label className="flex flex-col gap-1 text-sm font-semibold">Họ và tên<input className={INPUT} autoComplete="name" value={name} onChange={e=>setName(e.target.value)} required maxLength={150}/></label>}
        <label className="flex flex-col gap-1 text-sm font-semibold">Email<input className={INPUT} type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required maxLength={254}/></label>
        {registering && <><p className="text-xs text-text-secondary">Số điện thoại là tùy chọn và chỉ nên thêm khi có xác minh riêng.</p><label className="flex flex-col gap-1 text-sm font-semibold">Mật khẩu<input className={INPUT} type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)} required aria-describedby="password-rule"/></label>
          <p id="password-rule" className="text-xs text-text-secondary">{PASSWORD_HINT}</p>
          <label className="flex flex-col gap-1 text-sm font-semibold">Nhập lại mật khẩu<input className={INPUT} type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} required/></label>
          {policyStatus === "loading" ? <FormMessage message="Đang tải chính sách đăng ký…"/> : !policy ? <><FormMessage error message="Chưa có chính sách đăng ký khả dụng. Bạn chưa thể đăng ký."/><button type="button" className="min-h-[44px] text-action-blue underline" onClick={()=>void loadPolicy()}>Tải lại chính sách</button></> : <div className="rounded-lg border border-border-default p-3"><h2 className="font-semibold text-text-main break-words">{policy.title}</h2><p className="text-xs text-text-secondary">Phiên bản {policy.version}</p><p className="my-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-body-sm text-text-secondary" tabIndex={0}>{policy.text}</p><label className="flex min-h-[44px] gap-2 items-start text-body-sm"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={consent} onChange={e=>setConsent(e.target.checked)}/>Tôi đã đọc và đồng ý chính sách trên.</label></div>}</>}
        <button type="submit" disabled={busy || (registering && (!consent || !policy))} className={PRIMARY}>{busy ? "Đang yêu cầu mã…" : "Yêu cầu mã email"}</button>
      </fieldset>
    </form>
    <p className="text-xs text-text-secondary">Vì bảo mật, thông báo yêu cầu mã không xác nhận email có tài khoản hay không.</p>
    {!registering && <p className="text-xs text-text-secondary">Email cần được xác minh trước khi dùng mã đăng nhập hoặc đặt lại mật khẩu. Nếu chưa xác minh, hãy đăng nhập bằng mật khẩu và xác minh email trong hồ sơ.</p>}
  </IdentityFormShell>;
}
