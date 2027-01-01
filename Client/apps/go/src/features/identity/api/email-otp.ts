import { smartParkFetch, type AuthLoginResponse } from "@smartpark/ui";

export type OtpPurpose = "REGISTRATION" | "PASSWORD_RESET" | "LOGIN";
export type OtpChallenge = { status: "ACCEPTED"; challengeId: string; expiresInSeconds: number; retryAfterSeconds: number };
export type RegistrationPolicy = { policyId: string; version: number; title: string; text: string };
export type RegistrationConsent = { consentAccepted: true; consentPolicyId: string; consentVersion: number };
export type RegistrationDetails = RegistrationConsent & { fullName: string; password: string };
export const OTP_ROUTES: Record<OtpPurpose, { start: string; verify: string }> = {
  REGISTRATION: { start: "/register", verify: "/register/verify" },
  PASSWORD_RESET: { start: "/forgot-password", verify: "/forgot-password/verify" },
  LOGIN: { start: "/login/otp", verify: "/login/verify" },
};
export const PUBLIC_GO_AUTH_ROUTES = new Set(["/login", ...Object.values(OTP_ROUTES).flatMap(({ start, verify }) => [start, verify])]);
const BASE = "/api/v1/auth/go/email-otp";

function failure(status: number): string {
  if (status === 429) return "Có quá nhiều yêu cầu. Vui lòng thử lại sau.";
  if (status === 503 || status === 0) return "Xác thực email hiện chưa khả dụng. Vui lòng thử lại sau.";
  return "Không thể hoàn tất xác thực. Kiểm tra thông tin hoặc yêu cầu mã mới.";
}

const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export function isOtpChallenge(d: OtpChallenge | undefined): d is OtpChallenge {
  return d?.status === "ACCEPTED" && isUuid(d.challengeId) && Number.isFinite(d.expiresInSeconds) && d.expiresInSeconds > 0 &&
    Number.isFinite(d.retryAfterSeconds) && d.retryAfterSeconds >= 0;
}
export type EmailOtpStatus = { verified: boolean; email: string };

export async function getRegistrationPolicy() {
  const res = await smartParkFetch<RegistrationPolicy>(`${BASE}/registration-policy`);
  const p = res.data;
  return res.ok && res.status === 200 && p && isUuid(p.policyId) && Number.isSafeInteger(p.version) && p.version > 0 &&
    typeof p.title === "string" && p.title.trim() && typeof p.text === "string" && p.text.trim() ? p : null;
}
export async function requestEmailOtp(email: string, purpose: OtpPurpose, consent?: RegistrationConsent) {
  const res = await smartParkFetch<OtpChallenge>(`${BASE}/request`, {
    method: "POST", body: { email, purpose, ...(purpose === "REGISTRATION" && consent ? { consentAccepted: consent.consentAccepted, consentPolicyId: consent.consentPolicyId, consentVersion: consent.consentVersion } : {}) },
  });
  const d = res.data;
  if (!res.ok || res.status !== 202 || !isOtpChallenge(d)) {
    return { ok: false as const, message: failure(res.status), restartRegistration: purpose === "REGISTRATION" && res.status === 422 };
  }
  return { ok: true as const, challenge: d };
}

export async function completeEmailOtp(input: { purpose: OtpPurpose; challengeId: string; email: string; code: string; registration?: RegistrationDetails; newPassword?: string }): Promise<{ ok: boolean; message: string; restartRegistration?: boolean }> {
  const { purpose, challengeId, email, code, registration, newPassword } = input;
  const base = { challengeId, email, code };
  if (purpose === "REGISTRATION") {
    if (!registration) return { ok: false, message: "Vui lòng bắt đầu lại đăng ký." };
    const res = await smartParkFetch<{ status: "REGISTERED" }>(`${BASE}/register`, { method: "POST", body: { ...base, ...registration } });
    return res.ok && res.status === 201 && res.data?.status === "REGISTERED" ? { ok: true, message: "Đăng ký thành công. Bạn có thể đăng nhập." } : { ok: false, message: failure(res.status), restartRegistration: res.status === 422 };
  }
  if (purpose === "PASSWORD_RESET") {
    const res = await smartParkFetch<{ status: "PASSWORD_RESET" }>(`${BASE}/reset-password`, { method: "POST", body: { ...base, newPassword } });
    return res.ok && res.status === 200 && res.data?.status === "PASSWORD_RESET" ? { ok: true, message: "Mật khẩu đã được đặt lại. Vui lòng đăng nhập." } : { ok: false, message: failure(res.status) };
  }
  const res = await smartParkFetch<AuthLoginResponse>(`${BASE}/login`, { method: "POST", body: { ...base, deviceLabel: "SmartPark Go Web" } });
  return res.ok && res.status === 200 && typeof res.data?.accessToken === "string" && Boolean(res.data.accessToken)
    ? { ok: true, message: "Đăng nhập thành công." } : { ok: false, message: failure(res.status) };
}


// These are deliberately separate from the optional legacy email-only endpoints.
// A generic 202 means request accepted, never that a password/account was valid
// or that an email was delivered.
export async function requestPasswordEmailOtp(email: string, password: string) {
  const res = await smartParkFetch<OtpChallenge>(`${BASE}/password/request`, {
    method: "POST", body: { email, password },
  });
  const d = res.data;
  return res.ok && res.status === 202 && isOtpChallenge(d) &&
    d.expiresInSeconds === 300 && d.retryAfterSeconds === 60
      ? { ok: true as const, challenge: d }
      : { ok: false as const, message: failure(res.status) };
}

export async function completePasswordEmailOtp(input: { challengeId: string; email: string; password: string; code: string }) {
  const res = await smartParkFetch<AuthLoginResponse>(`${BASE}/password/login`, {
    method: "POST", body: { ...input, deviceLabel: "SmartPark Go Web" },
  });
  const d = res.data;
  // Match the canonical Go owner receipt and the stricter single DRIVER grant.
  // The access token is not persisted here: existing HttpOnly-cookie refresh
  // adopts the session after navigation.
  const valid = res.ok && res.status === 200 && d && typeof d.accessToken === "string" && d.accessToken.trim() &&
    d.tokenType === "Bearer" && d.portal === "GO" && isUuid(d.userId) &&
    typeof d.smartId === "string" && d.smartId.trim() && d.smartId === d.smartId.trim() && d.smartId !== "-" &&
    Array.isArray(d.roles) && d.roles.length === 1 &&
    d.roles[0]?.role === "DRIVER" && d.roles[0]?.lotId === null;
  return valid ? { ok: true as const, message: "Đăng nhập thành công." }
    : { ok: false as const, message: failure(res.status) };
}
