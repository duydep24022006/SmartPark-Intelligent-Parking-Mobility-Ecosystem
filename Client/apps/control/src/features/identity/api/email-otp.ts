import type { PlatformRole } from "@smartpark/ui";
import { isControlOtpAuthResponse, isControlOtpChallenge, type ControlOtpChallenge } from "./control-otp-contract";
export type { ControlOtpChallenge } from "./control-otp-contract";

const BASE = "/api/backend/api/v1/auth/control/email-otp";
export type ControlOtpCredentials = { email: string; password: string };
export type ControlOtpLogin = ControlOtpCredentials & { challengeId: string; code: string };

function failure(status: number) {
  if (status === 429) return "Có quá nhiều yêu cầu. Vui lòng thử lại sau.";
  if (status === 503 || status === 0 || status === 502) return "Xác thực email hiện chưa khả dụng. Vui lòng thử lại sau.";
  return "Không thể hoàn tất xác thực. Kiểm tra thông tin hoặc yêu cầu mã mới.";
}
async function post<T>(path: string, payload: unknown, signal: AbortSignal) {
  try {
    const response = await fetch(BASE + path, {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
      cache: "no-store", body: JSON.stringify(payload), signal,
    });
    const data: T | undefined = await response.json().catch(() => undefined);
    return { ok: response.ok, status: response.status, data };
  } catch { return { ok: false, status: 0, data: undefined }; }
}
export async function requestControlEmailOtp(credentials: ControlOtpCredentials, signal: AbortSignal) {
  const res = await post<ControlOtpChallenge>("/request", credentials, signal);
  const d = res.data;
  if (!res.ok || res.status !== 202 || !isControlOtpChallenge(d)) {
    return { ok: false as const, message: failure(res.status) };
  }
  return { ok: true as const, challenge: d };
}
export async function completeControlEmailOtp(payload: ControlOtpLogin, signal: AbortSignal): Promise<{ ok: false; message: string } | { ok: true; token: string; role: PlatformRole }> {
  const res = await post<unknown>("/login", { ...payload, deviceLabel: "SmartPark Control Web" }, signal);
  if (!res.ok || res.status !== 200 || !isControlOtpAuthResponse(res.data)) {
    return { ok: false as const, message: failure(res.status) };
  }
  return { ok: true as const, token: res.data.accessToken, role: res.data.roles[0].role };
}
