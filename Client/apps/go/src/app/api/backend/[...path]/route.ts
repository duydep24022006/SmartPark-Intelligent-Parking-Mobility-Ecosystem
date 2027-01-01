import { NextRequest, NextResponse } from "next/server";
import { readGoStatistics, type StatisticsPeriod } from "@/features/statistics/api/go-statistics";
import { readReservationReminderSummary } from "@/features/parking/api/reservation-reminders";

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

async function boundedPrivateSummaryJson(response: Response): Promise<unknown> {
  if (response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") { void response.body?.cancel(); return null; }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "", length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 8192) { void reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
  finally { reader.releaseLock(); }
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path } = await context.params;
  const cleanRelPath = path.join("/");
  const emailOtp = isEmailOtpPath(cleanRelPath);
  const paymentNoStore = isPaymentNoStorePath(cleanRelPath);
  const walkInQr = /^api\/v1\/me\/lots\/[^/]+\/walk-in-entry-qr(?:\/|$)/i.test(cleanRelPath);
  const exactWalkInQr = /^api\/v1\/me\/lots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/walk-in-entry-qr$/.test(cleanRelPath);
  const statistics = cleanRelPath === "api/v1/me/statistics";
  const reminders = cleanRelPath === "api/v1/me/reservation-reminders";
  const privateSummary = statistics || reminders;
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

  if (walkInQr) {
    if (!exactWalkInQr || request.nextUrl.search) return json({code:"VALIDATION_ERROR"},{status:400});
    if (request.method !== "POST") return json({code:"METHOD_NOT_ALLOWED"},{status:405});
    if (!request.headers.get("authorization")) return json({code:"AUTH_REQUIRED"},{status:401});
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return json({code:"FORBIDDEN"},{status:403});
  }

  let statisticsPeriod: StatisticsPeriod | null = null;
  if (statistics) {
    if (request.method !== "GET") return json({ code: "METHOD_NOT_ALLOWED" }, { status: 405 });
    const period = /^\?period=(7D|30D|90D)$/.exec(request.nextUrl.search)?.[1];
    if (!period || request.body || Number(request.headers.get("content-length") ?? 0) !== 0)
      return json({ code: "VALIDATION_ERROR" }, { status: 400 });
    if (!/^Bearer [^\s]+$/i.test(request.headers.get("authorization") ?? ""))
      return json({ code: "AUTH_REQUIRED" }, { status: 401 });
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return json({ code: "FORBIDDEN" }, { status: 403 });
    statisticsPeriod = period as StatisticsPeriod;
  }

  if (reminders) {
    if (request.method !== "GET") return json({ code: "METHOD_NOT_ALLOWED" }, { status: 405 });
    if (request.nextUrl.search || request.body || Number(request.headers.get("content-length") ?? 0) !== 0)
      return json({ code: "VALIDATION_ERROR" }, { status: 400 });
    if (!/^Bearer [^\s]+$/i.test(request.headers.get("authorization") ?? ""))
      return json({ code: "AUTH_REQUIRED" }, { status: 401 });
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return json({ code: "FORBIDDEN" }, { status: 403 });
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
  if (contentLengthHeader && Number(contentLengthHeader) > (walkInQr ? 0 : MAX_BODY_BYTES)) {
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
  if (walkInQr && (baseUrl.username || baseUrl.password)) return json({code:"DEPENDENCY_UNAVAILABLE"},{status:503});
  const forwardHeaders = new Headers();
  if (otpHeaders?.origin) forwardHeaders.set("Origin", otpHeaders.origin);
  if (otpHeaders?.site) forwardHeaders.set("Sec-Fetch-Site", otpHeaders.site);
  if (stagingEnabled && stagingKey) forwardHeaders.set("X-SmartPark-Staging-Key", stagingKey);
  for (const name of privateSummary ? ["authorization"] : ["authorization", "content-type", "if-match", "idempotency-key", "x-request-id"]) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  const rawCookie = walkInQr || privateSummary ? null : request.headers.get("cookie");
  if (rawCookie) {
    const match = rawCookie.match(/(?:^|;\s*)sp_refresh_go=([^;]+)/);
    if (match) {
      forwardHeaders.set("cookie", `sp_refresh_token=${match[1]}`);
    }
  }

  try {
    let body: string | undefined = undefined;
    if (walkInQr) {
      if (request.body) {
        const reader = request.body.getReader();
        try {
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            if (next.value.byteLength) { await reader.cancel(); return json({code:"VALIDATION_ERROR"},{status:400}); }
          }
        } finally { reader.releaseLock(); }
      }
    } else if (request.method !== "GET" && request.method !== "HEAD") {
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
      ...(stagingEnabled || emailOtp || walkInQr || privateSummary ? { redirect: "error" as const } : {}),
    });

    if (reminders) {
      if (!upstream.ok) {
        void upstream.body?.cancel();
        const status = upstream.status;
        if (status === 401) return json({ code: "AUTH_REQUIRED" }, { status });
        if (status === 403) return json({ code: "FORBIDDEN" }, { status });
        return json({ code: "REMINDERS_UNAVAILABLE" }, { status: [400, 404, 422, 429, 503].includes(status) ? status : 502 });
      }
      if (upstream.status !== 200) { void upstream.body?.cancel(); return json({ code: "INVALID_REMINDERS_RESPONSE" }, { status: 502 }); }
      const value = readReservationReminderSummary(await boundedPrivateSummaryJson(upstream));
      return value ? json(value, { status: 200 }) : json({ code: "INVALID_REMINDERS_RESPONSE" }, { status: 502 });
    }

    if (statisticsPeriod) {
      // This private read never adopts cookies, redirects, validators or
      // arbitrary upstream error/body fields into the browser session.
      if (!upstream.ok) {
        void upstream.body?.cancel();
        const status = upstream.status;
        if (status === 401) return json({ code: "AUTH_REQUIRED" }, { status });
        if (status === 403) return json({ code: "FORBIDDEN" }, { status });
        if ([400, 404, 422, 429, 503].includes(status))
          return json({ code: "STATISTICS_UNAVAILABLE" }, { status });
        return json({ code: "STATISTICS_UNAVAILABLE" }, { status: 502 });
      }
      if (upstream.status !== 200) { void upstream.body?.cancel(); return json({ code: "INVALID_STATISTICS_RESPONSE" }, { status: 502 }); }
      const value = readGoStatistics(await boundedPrivateSummaryJson(upstream), statisticsPeriod);
      return value ? json(value, { status: 200 }) : json({ code: "INVALID_STATISTICS_RESPONSE" }, { status: 502 });
    }

    if (walkInQr && (!upstream.body || upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json"))
      return json({code:"INVALID_QR_RESPONSE"},{status:502});
    let qrResponse: string | null = null;
    if (walkInQr && upstream.body) {
      const reader=upstream.body.getReader();const chunks:Uint8Array[]=[];let size=0;
      try {
        for (;;) {
          const next=await reader.read();if(next.done)break;
          size+=next.value.byteLength;
          if(size>4096){await reader.cancel();return json({code:"INVALID_QR_RESPONSE"},{status:502});}
          chunks.push(next.value);
        }
      } finally { reader.releaseLock(); }
      qrResponse=Buffer.concat(chunks).toString("utf8");
      try {
        const value: unknown = JSON.parse(qrResponse);
        if (!value || typeof value !== "object" || Array.isArray(value)) return json({code:"INVALID_QR_RESPONSE"},{status:502});
        const data = value as Record<string, unknown>;
        const epochMicros = (v: unknown): number | null => {
          if (typeof v !== "string") return null;
          const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(v);
          if (!parts) return null;
          const whole = Date.parse(parts[1] + "Z");
          if (!Number.isFinite(whole) || new Date(whole).toISOString().slice(0, 19) !== parts[1]) return null;
          const micros = whole * 1000 + Number((parts[2] ?? "").padEnd(6, "0"));
          return Number.isSafeInteger(micros) ? micros : null;
        };
        const issued = epochMicros(data.issuedAt), expires = epochMicros(data.expiresAt);
        const safeText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 &&
          v.length <= max && !/SP-[A-Z-]*ENTRY-|[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/i.test(v);
        const optionalText = (key: string, max: number) => !(key in data) || safeText(data[key], max);
        const safeFieldErrors = !("fieldErrors" in data) || (Array.isArray(data.fieldErrors) && data.fieldErrors.length <= 16 &&
          data.fieldErrors.every((item: unknown) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return false;
            const field = item as Record<string, unknown>;
            return Object.keys(field).length === 2 && safeText(field.field, 128) && safeText(field.message, 512);
          }));
        const validError = upstream.status >= 400 && upstream.status <= 599 &&
          (safeText(data.code, 64) && /^[A-Z][A-Z0-9_]{1,63}$/.test(data.code) &&
           Object.keys(data).every(k => ["code","message","fieldErrors","requestId"].includes(k)) &&
           optionalText("message", 1024) && optionalText("requestId", 128) && safeFieldErrors ||
           data.status === upstream.status && safeText(data.error, 128) &&
           Object.keys(data).every(k => ["timestamp","status","error","message","path"].includes(k)) &&
           optionalText("timestamp", 64) && optionalText("message", 1024) &&
           (!("path" in data) || data.path === "/" + cleanRelPath));
        const valid = upstream.ok
          ? upstream.status === 200 && Object.keys(data).length === 4 && data.lotId === path[4] &&
            typeof data.qrToken === "string" && /^SP-WALK-IN-ENTRY-[A-Za-z0-9_-]{43}$/.test(data.qrToken) &&
            issued !== null && expires !== null && expires > issued && expires - issued <= 60_000_000
          : validError;
        if (!valid) return json({code:"INVALID_QR_RESPONSE"},{status:502});
        qrResponse = JSON.stringify(data);
      } catch { return json({code:"INVALID_QR_RESPONSE"},{status:502}); }
    }
    // Fetch responses with these statuses must have a null body (including an empty string).
    const respText = walkInQr ? qrResponse : upstream.status === 204 || upstream.status === 205 || upstream.status === 304
      ? null
      : await upstream.text();
    const resHeaders = new Headers();
    if (emailOtp) {
      const cacheControl = upstream.headers.get("cache-control");
      // Preserve authoritative upstream no-store; fail safe even on upstream errors.
      resHeaders.set("Cache-Control", cacheControl && /(^|,)\s*no-store(?:\s*,|$)/i.test(cacheControl) ? cacheControl : "no-store");
    }
    // VNPAY IPN is a signed GET with effects. Never allow an intermediary to serve a cached callback or private order response.
    if (paymentNoStore || walkInQr) resHeaders.set("Cache-Control", "no-store");
    const ct = upstream.headers.get("content-type");
    if (ct) resHeaders.set("content-type", ct);
    const etag = upstream.headers.get("etag");
    if (etag) resHeaders.set("ETag", etag);
    const reqId = upstream.headers.get("x-request-id");
    if (reqId) resHeaders.set("X-Request-Id", reqId);

    const setCookies = upstream.headers.getSetCookie();
    for (const cookieStr of setCookies) {
      if (walkInQr) continue;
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
