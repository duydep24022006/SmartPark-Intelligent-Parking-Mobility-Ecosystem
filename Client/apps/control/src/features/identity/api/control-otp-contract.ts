import type { PlatformRole } from "@smartpark/ui";

export type ControlOtpChallenge = { status: "ACCEPTED"; challengeId: string; expiresInSeconds: 300; retryAfterSeconds: 60 };
type ControlGrant = { role: PlatformRole; lotId: null };
export type ControlOtpAuthResponse = {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  userId: string;
  portal: "CONTROL";
  roles: [ControlGrant, ...ControlGrant[]];
  smartId?: string;
  fullName?: string;
};
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}
function grant(value: unknown): value is ControlGrant {
  return record(value) && value.lotId === null &&
    (value.role === "SYS_ADMIN" || value.role === "SYS_ACCOUNTANT" || value.role === "SYS_SUPPORT");
}
export function isControlOtpChallenge(value: unknown): value is ControlOtpChallenge {
  return record(value) && value.status === "ACCEPTED" && uuid(value.challengeId) &&
    value.expiresInSeconds === 300 && value.retryAfterSeconds === 60;
}
// Structural contract only; the server remains responsible for token signature and session validity.
export function isControlOtpAuthResponse(value: unknown): value is ControlOtpAuthResponse {
  return record(value) && value.portal === "CONTROL" && value.tokenType === "Bearer" &&
    uuid(value.userId) && typeof value.expiresIn === "number" && Number.isSafeInteger(value.expiresIn) && value.expiresIn > 0 &&
    typeof value.accessToken === "string" && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value.accessToken) &&
    Array.isArray(value.roles) && value.roles.length > 0 && value.roles.every(grant) &&
    (value.smartId === undefined || typeof value.smartId === "string") &&
    (value.fullName === undefined || typeof value.fullName === "string");
}
