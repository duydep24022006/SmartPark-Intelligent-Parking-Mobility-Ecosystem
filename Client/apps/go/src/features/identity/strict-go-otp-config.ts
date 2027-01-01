import "server-only";

// Match the existing backend cutover flag. The server passes only a boolean
// to login routes; no public env variable or credential is exposed.
export function strictGoEmailLoginEnabled(): boolean {
  return process.env.SMARTPARK_GO_EMAIL_OTP_LOGIN_REQUIRED === "true";
}
