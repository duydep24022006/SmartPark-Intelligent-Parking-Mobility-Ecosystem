import { NextRequest, NextResponse } from "next/server";
import { isControlOtpAuthResponse, isControlOtpChallenge } from "@/features/identity/api/control-otp-contract";

const BACKEND_BASE = process.env.SMARTPARK_API_URL ?? "http://127.0.0.1:8080";
const REFRESH_COOKIE_NAME = "sp_refresh_control";
const REFRESH_COOKIE_PATH = "/api/backend/api/v1/auth";
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const ALLOWED_PREFIXES = ["api/v1/auth/", "api/v1/super-admin/"] as const;

function hasUnsafeSegment(segments: string[]): boolean {
  if (segments.length === 0) return true;
  return segments.some(
    (seg) =>
      !seg ||
      seg === "." ||
      seg === ".." ||
      seg.includes("..") ||
      seg.includes("\\") ||
      seg.includes("/") ||
      /%2e/i.test(seg) ||
      /[\x00-\x1f\x7f]/.test(seg)
  );
}

function isAllowedPath(relPath: string): boolean {
  return ALLOWED_PREFIXES.some(
    (prefix) => relPath.startsWith(prefix) || relPath === prefix.slice(0, -1)
  );
}

const CONTROL_OTP_BASE = "api/v1/auth/control/email-otp";
function isOtpPath(path: string): boolean {
  return path.split("/").some(segment => segment.toLowerCase() === "email-otp");
}
function verifiedControlOtpOrigin(request: NextRequest): string | null | undefined {
  const raw = process.env.SMARTPARK_STAGING_CONTROL_EMAIL_OTP_ALLOWED_ORIGINS;
  if (!raw?.trim()) return null;
  try {
    const origins = raw.split(",").map(value => {
      const input = value.trim();
      const parsed = new URL(input);
      if (parsed.protocol !== "https:" || parsed.hostname.includes("*") ||
          parsed.username || parsed.password || parsed.pathname !== "/" ||
          parsed.search || parsed.hash || (input !== parsed.origin && input !== parsed.origin + "/")) throw new Error("Invalid OTP origin");
      return parsed;
    });
    const host = request.headers.get("host");
    const origin = request.headers.get("origin");
    const site = request.headers.get("sec-fetch-site");
    if (!host || !origin || (site !== null && site !== "same-origin")) return null;
    return origins.some(value => value.host.toLowerCase() === host.toLowerCase() && value.origin === origin) ? origin : null;
  } catch { return undefined; }
}
function rewriteSetCookie(rawCookie: string): string {
  let rewritten = rawCookie
    .replace(/sp_refresh_token=/gi, `${REFRESH_COOKIE_NAME}=`)
    .replace(/Path=\/api\/v1\/auth/gi, `Path=${REFRESH_COOKIE_PATH}`);
  if (!/;\s*HttpOnly/i.test(rewritten)) {
    rewritten += "; HttpOnly";
  }
  if (!/;\s*SameSite=/i.test(rewritten)) {
    rewritten += "; SameSite=Lax";
  }
  return rewritten;
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  const cleanRelPath = path.join("/");
  const emailOtp = isOtpPath(cleanRelPath);
  const json = (body: unknown, init: ResponseInit) => {
    const headers = new Headers(init.headers);
    if (emailOtp) headers.set("Cache-Control", "no-store");
    return NextResponse.json(body, { ...init, headers });
  };
  if (hasUnsafeSegment(path)) {
    return json(
      { code: "VALIDATION_ERROR", message: "Đường dẫn yêu cầu không hợp lệ" },
      { status: 400 }
    );
  }

  if (!isAllowedPath(cleanRelPath)) {
    return json(
      { code: "FORBIDDEN", message: "Đường dẫn API không thuộc phạm vi cổng quản trị" },
      { status: 403 }
    );
  }

  let otpOrigin: string | null = null;
  if (emailOtp) {
    if (cleanRelPath !== CONTROL_OTP_BASE + "/request" && cleanRelPath !== CONTROL_OTP_BASE + "/login") return json({ code: "FORBIDDEN" }, { status: 403 });
    if (request.method !== "POST") return json({ code: "METHOD_NOT_ALLOWED" }, { status: 405 });
    if (request.nextUrl.search) return json({ code: "VALIDATION_ERROR" }, { status: 400 });
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return json({ code: "UNSUPPORTED_MEDIA_TYPE" }, { status: 415 });
    if (process.env.SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED !== "true" ||
        process.env.SMARTPARK_CONTROL_EMAIL_OTP_UI_ENABLED !== "true" ||
        process.env.SMARTPARK_STAGING_GATE_ENABLED !== "true" ||
        !process.env.SMARTPARK_STAGING_CONTROL_EMAIL_OTP_ALLOWED_ORIGINS?.trim()) {
      return json({ code: "OTP_UNAVAILABLE" }, { status: 503 });
    }
    const verifiedOrigin = verifiedControlOtpOrigin(request);
    if (verifiedOrigin === undefined) return json({ code: "OTP_UNAVAILABLE" }, { status: 503 });
    otpOrigin = verifiedOrigin;
    if (!otpOrigin) return json({ code: "FORBIDDEN" }, { status: 403 });
  }

  let baseUrl: URL;
  let targetUrl: URL;
  try {
    baseUrl = new URL(BACKEND_BASE);
    targetUrl = new URL(`/${cleanRelPath}${request.nextUrl.search}`, baseUrl);
  } catch {
    return json(
      { code: "VALIDATION_ERROR", message: "Không thể phân giải đường dẫn đích" },
      { status: 400 }
    );
  }

  if (targetUrl.origin !== baseUrl.origin || targetUrl.pathname !== `/${cleanRelPath}`) {
    return json(
      { code: "FORBIDDEN", message: "Phát hiện đường dẫn vượt phạm vi cho phép" },
      { status: 403 }
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_BODY_BYTES) {
    return json(
      { code: "VALIDATION_ERROR", message: "Kích thước dữ liệu gửi lên vượt giới hạn cho phép" },
      { status: 413 }
    );
  }

  // Staging perimeter is a server-to-server credential, never a browser header.
  const stagingEnabled = process.env.SMARTPARK_STAGING_GATE_ENABLED === "true";
  const stagingKey = process.env.SMARTPARK_STAGING_ACCESS_TOKEN;
  if (stagingEnabled && (!stagingKey || !/^[a-f0-9]{64}$/.test(stagingKey) ||
      targetUrl.protocol !== "https:" || baseUrl.username || baseUrl.password)) {
    return json({ code: "STAGING_UNAVAILABLE" }, { status: 503 });
  }
  const forwardHeaders = new Headers();
  if (otpOrigin) {
    forwardHeaders.set("Origin", otpOrigin);
    const site = request.headers.get("sec-fetch-site");
    if (site) forwardHeaders.set("Sec-Fetch-Site", site);
  }
  if (stagingEnabled && stagingKey) forwardHeaders.set("X-SmartPark-Staging-Key", stagingKey);
  for (const name of ["authorization", "content-type", "if-match", "idempotency-key", "x-request-id"]) {
    if (emailOtp && name === "authorization") continue;
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  const rawCookie = request.headers.get("cookie");
  if (rawCookie && !emailOtp) {
    const match = rawCookie.match(/(?:^|;\s*)sp_refresh_control=([^;]+)/);
    if (match) {
      forwardHeaders.set("cookie", `sp_refresh_token=${match[1]}`);
    }
  }

  try {
    let body: string | undefined = undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      body = await request.text();
      if (Buffer.byteLength(body, "utf8") > MAX_BODY_BYTES) {
        return json(
          { code: "VALIDATION_ERROR", message: "Kích thước dữ liệu gửi lên vượt giới hạn cho phép" },
          { status: 413 }
        );
      }
    }

    const upstream = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body,
      cache: "no-store",
      ...(stagingEnabled || emailOtp ? { redirect: "error" as const } : {}),
    });

    const respText = await upstream.text();
    if (emailOtp) {
      // Only project the documented OTP contract. Never relay arbitrary upstream
      // error bodies, alternate tokens or unrelated cookies.
      if (!upstream.ok) return json({ code: "OTP_FAILED" }, { status: upstream.status });
      if (upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
        return json({ code: "OTP_UNAVAILABLE" }, { status: 502 });
      }
      let data: unknown;
      try { data = JSON.parse(respText); }
      catch { return json({ code: "OTP_UNAVAILABLE" }, { status: 502 }); }
      if (cleanRelPath === CONTROL_OTP_BASE + "/request") {
        if (upstream.status !== 202 || !isControlOtpChallenge(data)) return json({ code: "OTP_UNAVAILABLE" }, { status: 502 });
        return json({ status: data.status, challengeId: data.challengeId, expiresInSeconds: data.expiresInSeconds, retryAfterSeconds: data.retryAfterSeconds }, { status: 202 });
      }
      if (upstream.status !== 200 || !isControlOtpAuthResponse(data)) return json({ code: "OTP_UNAVAILABLE" }, { status: 502 });
      const refreshCookies = upstream.headers.getSetCookie().filter(cookie => /^sp_refresh_token=[^;\s]+(?:;|$)/.test(cookie));
      const refreshCookie = refreshCookies[0];
      if (refreshCookies.length !== 1 || !refreshCookie || !/;\s*Path=\/api\/v1\/auth(?:;|$)/i.test(refreshCookie) ||
          /;\s*Domain=/i.test(refreshCookie)) return json({ code: "OTP_UNAVAILABLE" }, { status: 502 });
      return json({
        accessToken: data.accessToken, tokenType: data.tokenType, expiresIn: data.expiresIn,
        userId: data.userId, portal: data.portal, roles: data.roles.map(({ role, lotId }) => ({ role, lotId })),
        ...(data.smartId !== undefined ? { smartId: data.smartId } : {}),
        ...(data.fullName !== undefined ? { fullName: data.fullName } : {}),
      }, { status: 200, headers: { "Set-Cookie": rewriteSetCookie(refreshCookie) } });
    }
    const resHeaders = new Headers();
    const ct = upstream.headers.get("content-type");
    if (ct) resHeaders.set("content-type", ct);
    const etag = upstream.headers.get("etag");
    if (etag) resHeaders.set("ETag", etag);
    const reqId = upstream.headers.get("x-request-id");
    if (reqId) resHeaders.set("X-Request-Id", reqId);

    const setCookies = upstream.headers.getSetCookie();
    for (const cookieStr of setCookies) {
      resHeaders.append("Set-Cookie", rewriteSetCookie(cookieStr));
    }

    return new NextResponse(respText, { status: upstream.status, headers: resHeaders });
  } catch {
    return json(
      { offline: true, message: "Dịch vụ hệ thống tạm thời chưa phản hồi" },
      { status: 503, headers: { "X-SmartPark-Backend": "offline" } }
    );
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const PUT = proxyRequest;
export const DELETE = proxyRequest;
