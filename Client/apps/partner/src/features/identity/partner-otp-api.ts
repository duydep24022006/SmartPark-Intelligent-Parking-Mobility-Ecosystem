import type { AuthLoginResponse, ApiResult } from "@smartpark/ui";

const BASE = "/api/backend/api/v1/auth/partner/email-otp";
export interface PartnerOtpChallenge {
  status: "ACCEPTED";
  challengeId: string;
  expiresInSeconds: number;
  retryAfterSeconds: number;
}
async function postOtp<T>(action: "request" | "login", body: unknown, signal: AbortSignal): Promise<ApiResult<T>> {
  try {
    const response = await fetch(BASE + "/" + action, {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify(body), credentials: "same-origin", cache: "no-store", signal,
    });
    if (!response.ok) return {ok: false, status: response.status};
    return {ok: true, status: response.status, data: await response.json() as T};
  } catch { return {ok: false, status: 503, offline: true}; }
}
export async function requestPartnerOtp(email: string, password: string, signal: AbortSignal) {
  const result = await postOtp<PartnerOtpChallenge>("request", {email, password}, signal);
  const data = result.data;
  if (result.ok && (result.status !== 202 || data?.status !== "ACCEPTED" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.challengeId) ||
      data.expiresInSeconds !== 300 || data.retryAfterSeconds !== 60)) return {ok: false, status: 503} as ApiResult<PartnerOtpChallenge>;
  return result;
}
// The backend issues the canonical AuthTokenResponse only after verification.
// This is a structural check, not JWT signature or authorization verification.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
export function isPartnerOtpAuthResponse(value: unknown): value is AuthLoginResponse {
  if (!value || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  return data.portal === "PARTNER" && isUuid(data.userId) &&
    data.tokenType === "Bearer" && typeof data.expiresIn === "number" && Number.isSafeInteger(data.expiresIn) && data.expiresIn > 0 &&
    typeof data.accessToken === "string" && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(data.accessToken) &&
    Array.isArray(data.roles) && data.roles.length > 0 && data.roles.every((grant: unknown) => {
      if (!grant || typeof grant !== "object") return false;
      const role = grant as Record<string, unknown>;
      return (role.role === "OWNER" || role.role === "MANAGER" || role.role === "GUARD") && isUuid(role.lotId);
    });
}
export async function verifyPartnerOtp(email: string, password: string, challengeId: string, code: string, signal: AbortSignal) {
  const result = await postOtp<AuthLoginResponse>("login", {email, password, challengeId, code, deviceLabel: "SmartPark Partner Web"}, signal);
  if (result.ok && (result.status !== 200 || !isPartnerOtpAuthResponse(result.data))) return {ok: false, status: 502} as ApiResult<AuthLoginResponse>;
  return result;
}
export function partnerOtpError(status: number, phase: "request" | "verify"): string {
  if (status === 429) return "Bạn đã thử quá nhiều lần. Vui lòng chờ rồi thử lại.";
  if (status >= 500) return "Dịch vụ xác thực tạm thời chưa phản hồi. Vui lòng thử lại.";
  return phase === "request"
    ? "Không thể thực hiện yêu cầu. Kiểm tra thông tin đăng nhập và thử lại."
    : "Mã xác thực hoặc thông tin đăng nhập không hợp lệ. Hãy thử lại hoặc bắt đầu lại.";
}