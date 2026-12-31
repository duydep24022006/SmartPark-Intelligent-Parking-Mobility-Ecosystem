import { NextRequest, NextResponse } from "next/server";

const BACKEND_BASE = process.env.SMARTPARK_API_URL ?? "http://127.0.0.1:8080";
const REFRESH_COOKIE_NAME = "sp_refresh_go";
const REFRESH_COOKIE_PATH = "/api/backend/api/v1/auth";
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const ALLOWED_PREFIXES = ["api/v1/auth/", "api/v1/public/", "api/v1/me/"] as const;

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

function isEmailOtpPath(path: string): boolean {
  return ["api/v1/auth/go/email-otp", "api/v1/me/email-otp"].some(prefix => path === prefix || path.startsWith(`${prefix}/`));
}

function isPaymentNoStorePath(path: string): boolean {
  return path === "api/v1/public/vnpay/ipn" || path === "api/v1/public/vnpay/return" ||
    path === "api/v1/me/wallet/topups/catalog" || path === "api/v1/me/wallet/topups/orders" ||
    /^api\/v1\/me\/wallet\/topups\/orders\/[^/]+$/.test(path);
}

// Explicit server-only origin list; never infer a trusted origin from arbitrary
// X-Forwarded-Host/Proto, wildcard Vercel domains, or a browser-supplied Origin.
function configuredOtpOrigins(): URL[] | null {
  const raw = process.env.SMARTPARK_GO_OTP_ALLOWED_ORIGINS;
  if (!raw?.trim()) return null;
  try {
    const origins = raw.split(",").map(value => {
      const input = value.trim();
      const parsed = new URL(input);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      if (parsed.hostname.includes("*") || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash ||
          (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) ||
          (input !== parsed.origin && input !== `${parsed.origin}/`)) throw new Error("Invalid OTP origin");
      return parsed;
    });
    // One unambiguous scheme/origin per authority. Fail closed on conflicts.
    const unique = [...new Map(origins.map(origin => [origin.origin, origin])).values()];
    if (new Set(unique.map(origin => origin.host)).size !== unique.length) return null;
    return unique;
  } catch { return null; }
}

function verifiedOtpOrigin(request: NextRequest, origins: URL[]): { origin: string | null; site: string | null } | null {
  const host = request.headers.get("host");
  const configured = origins.find(origin => origin.host.toLowerCase() === host?.toLowerCase());
  if (!configured) return null;
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  // A sibling domain is not the same origin. Even a configured second alias
  // cannot initiate a mutation against this Host. Older browsers may omit
  // Fetch Metadata, but must still supply the exact Origin on mutations.
  if (site !== null && site !== "same-origin") return null;
  if (origin !== null && origin !== configured.origin) return null;
  const safeRead = request.method === "GET" || request.method === "HEAD";
  if (origin === null && (!safeRead || site !== "same-origin")) return null;
  return { origin, site };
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
  const emailOtp = isEmailOtpPath(cleanRelPath);
  const paymentNoStore = isPaymentNoStorePath(cleanRelPath);
  const json = (body: unknown, init: ResponseInit) => {
    const headers = new Headers(init.headers);
    headers.set("Cache-Control", "no-store");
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
      { code: "FORBIDDEN", message: "Đường dẫn API không thuộc phạm vi ứng dụng tài xế" },
      { status: 403 }
    );
  }

  let otpHeaders: { origin: string | null; site: string | null } | null = null;
  if (emailOtp) {
    const origins = configuredOtpOrigins();
    if (!origins) return json({ code: "OTP_UNAVAILABLE" }, { status: 503 });
    otpHeaders = verifiedOtpOrigin(request, origins);
    if (!otpHeaders) return json({ code: "FORBIDDEN" }, { status: 403 });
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
  if (otpHeaders?.origin) forwardHeaders.set("Origin", otpHeaders.origin);
  if (otpHeaders?.site) forwardHeaders.set("Sec-Fetch-Site", otpHeaders.site);
  if (stagingEnabled && stagingKey) forwardHeaders.set("X-SmartPark-Staging-Key", stagingKey);
  for (const name of ["authorization", "content-type", "if-match", "idempotency-key", "x-request-id"]) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  const rawCookie = request.headers.get("cookie");
  if (rawCookie) {
    const match = rawCookie.match(/(?:^|;\s*)sp_refresh_go=([^;]+)/);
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

    // Fetch responses with these statuses must have a null body (including an empty string).
    const respText = upstream.status === 204 || upstream.status === 205 || upstream.status === 304
      ? null
      : await upstream.text();
    const resHeaders = new Headers();
    if (emailOtp) {
      const cacheControl = upstream.headers.get("cache-control");
      // Preserve authoritative upstream no-store; fail safe even on upstream errors.
      resHeaders.set("Cache-Control", cacheControl && /(^|,)\s*no-store(?:\s*,|$)/i.test(cacheControl) ? cacheControl : "no-store");
    }
    // VNPAY IPN is a signed GET with effects. Never allow an intermediary to serve a cached callback or private order response.
    if (paymentNoStore) resHeaders.set("Cache-Control", "no-store");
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
