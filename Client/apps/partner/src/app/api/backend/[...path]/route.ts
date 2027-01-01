import { NextRequest, NextResponse } from "next/server";
import { partnerOtpEnabled, configuredPartnerOtpOrigins } from "@/features/identity/partner-otp-config";
import { isPartnerOtpAuthResponse } from "@/features/identity/partner-otp-api";

const BACKEND_BASE = process.env.SMARTPARK_API_URL ?? "http://127.0.0.1:8080";
const REFRESH_COOKIE_NAME = "sp_refresh_partner";
const REFRESH_COOKIE_PATH = "/api";
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const MAX_EVIDENCE_BYTES = 512 * 1024;
const ALLOWED_PREFIXES = ["api/v1/auth/", "api/v1/partner/", "api/v1/public/"] as const;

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

// Only the three approved gate-evidence routes use image/binary handling.
const UUID_SEGMENT = "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const HANDOVER_ROUTE = new RegExp(`^api/v1/partner/lots/${UUID_SEGMENT}/handover$`);
const EVIDENCE_ROUTE = new RegExp(`^api/v1/partner/lots/${UUID_SEGMENT}/sessions/${UUID_SEGMENT}/evidence(?:/(ENTRY|EXIT)|/(${UUID_SEGMENT})/content)?$`);
async function readLimitedBytes(stream: ReadableStream<Uint8Array> | null, limit: number, waitForCancel = true): Promise<ArrayBuffer | null> {
  if(!stream) return new ArrayBuffer(0);
  const reader=stream.getReader();const chunks:Uint8Array[]=[];let size=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){if(waitForCancel)await reader.cancel();else void reader.cancel().catch(()=>{});return null;}chunks.push(value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return bytes.buffer;
  } finally {reader.releaseLock();}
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
  if (hasUnsafeSegment(path)) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", message: "Đường dẫn yêu cầu không hợp lệ" },
      { status: 400 }
    );
  }

  const cleanRelPath = path.join("/");
  // Never forward a retired Partner wallet-credit request, including from a cached client.
  // Detection only: a cached client may send nested URL escapes and Spring may
  // interpret matrix parameters. Every decode shrinks the segment; never forward
  // this normalized representation or change a legitimate unrelated route.
  const pathWithoutMatrixParams = path.map(segment => {
    let value = segment;
    for (;;) {
      const decoded = value.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)));
      if (decoded === value) return value.split(";")[0];
      value = decoded;
    }
  }).join("/");
  if (/^api\/v1\/partner\/lots\/[^/]+\/finance\/assisted-topup(?:\/|$)/i.test(pathWithoutMatrixParams)) {
    return NextResponse.json({ code: "ASSISTED_TOPUP_RETIRED", message: "Bãi xe không còn nhận nạp hộ ví." },
      { status: 410, headers: { "Cache-Control": "no-store" } });
  }
  const otpNamespace = /(?:^|\/)email-otp(?:\/|$)/i.test(cleanRelPath);
  const otpRequest = cleanRelPath === "api/v1/auth/partner/email-otp/request";
  const otpLogin = cleanRelPath === "api/v1/auth/partner/email-otp/login";
  const emailOtp = otpRequest || otpLogin;
  const otpJson = (body: unknown, status: number) => NextResponse.json(body, {status, headers: {"Cache-Control": "no-store"}});
  if (otpNamespace && !emailOtp) return otpJson({code: "FORBIDDEN"}, 403);
  let otpOrigin: string | null = null;
  let otpSite: string | null = null;
  if (emailOtp) {
    if (request.method !== "POST") return otpJson({code: "METHOD_NOT_ALLOWED"}, 405);
    if (request.nextUrl.search) return otpJson({code: "VALIDATION_ERROR"}, 400);
    if (!partnerOtpEnabled()) return otpJson({code: "OTP_UNAVAILABLE"}, 503);
    const configured = configuredPartnerOtpOrigins();
    if (!configured) return otpJson({code: "OTP_UNAVAILABLE"}, 503);
    const host = request.headers.get("host");
    otpOrigin = request.headers.get("origin");
    otpSite = request.headers.get("sec-fetch-site");
    if (!otpOrigin || !configured.some(origin => origin.host.toLowerCase() === host?.toLowerCase() && origin.origin === otpOrigin) ||
        (otpSite !== null && otpSite !== "same-origin")) return otpJson({code: "FORBIDDEN"}, 403);
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return otpJson({code: "UNSUPPORTED_MEDIA_TYPE"}, 415);
  }
  if (!isAllowedPath(cleanRelPath)) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Đường dẫn API không thuộc phạm vi cổng đối tác" },
      { status: 403 }
    );
  }

  const handoverNamespace = /^api\/v1\/partner\/lots\/[^/]+\/handover(?:\/|$)/.test(cleanRelPath);
  const handover = HANDOVER_ROUTE.test(cleanRelPath);
  const handoverJson = (code: string, status: number) => NextResponse.json({code}, {status, headers: {"Cache-Control": "no-store"}});
  if (handoverNamespace && !handover) return handoverJson("VALIDATION_ERROR", 400);
  if (handover && request.method !== "GET") return handoverJson("METHOD_NOT_ALLOWED", 405);
  if (handover && request.nextUrl.search) return handoverJson("VALIDATION_ERROR", 400);
  const evidenceRoute = EVIDENCE_ROUTE.exec(cleanRelPath);
  const evidence = evidenceRoute !== null;
  const binaryUpload = Boolean(evidenceRoute?.[1]);
  const binaryContent = Boolean(evidenceRoute?.[2]);
  const json = (body: unknown, init: ResponseInit) => {
    if(!evidence && !emailOtp && !handover)return NextResponse.json(body,init);
    const headers=new Headers(init.headers);headers.set("Cache-Control","no-store");
    return NextResponse.json(body,{...init,headers});
  };
  if(evidence && ((binaryUpload && request.method!=="POST") || (!binaryUpload && request.method!=="GET"))) {
    return json({code:"METHOD_NOT_ALLOWED"},{status:405});
  }
  if(binaryUpload && request.headers.get("content-type")?.trim().toLowerCase()!=="image/jpeg") {
    return json({code:"UNSUPPORTED_MEDIA_TYPE"},{status:415});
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
  if (contentLengthHeader && Number(contentLengthHeader) > (binaryUpload ? MAX_EVIDENCE_BYTES : MAX_BODY_BYTES)) {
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
  if (stagingEnabled && stagingKey) forwardHeaders.set("X-SmartPark-Staging-Key", stagingKey);
  for (const name of ["authorization", "content-type", "if-match", "idempotency-key", "x-request-id"]) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  if (emailOtp) {
    forwardHeaders.delete("authorization");
    if (otpOrigin) forwardHeaders.set("Origin", otpOrigin);
    if (otpSite) forwardHeaders.set("Sec-Fetch-Site", otpSite);
  }
  const rawCookie = emailOtp || handover ? null : request.headers.get("cookie");
  if (rawCookie) {
    const match = rawCookie.match(/(?:^|;\s*)sp_refresh_partner=([^;]+)/);
    if (match) {
      forwardHeaders.set("cookie", `sp_refresh_token=${match[1]}`);
    }
  }

  try {
    let body: string | ArrayBuffer | undefined;
    if (binaryUpload) {
      const bytes=await readLimitedBytes(request.body,MAX_EVIDENCE_BYTES);
      if(!bytes)return json({code:"PAYLOAD_TOO_LARGE"},{status:413});
      if(!bytes.byteLength)return json({code:"VALIDATION_ERROR"},{status:400});
      body=bytes;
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
      ...(stagingEnabled || evidence || emailOtp || handover ? { redirect: "error" as const } : {}),
    });

    const resHeaders = new Headers();
    if(evidence || emailOtp || handover)resHeaders.set("Cache-Control","no-store");
    let responseBody: string | ArrayBuffer;
    if(binaryContent && upstream.ok){
      const contentType=upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      const length=upstream.headers.get("content-length");
      if(contentType!=="image/jpeg" || (length && Number(length)>MAX_EVIDENCE_BYTES))return json({code:"INVALID_IMAGE_RESPONSE"},{status:502});
      const bytes=await readLimitedBytes(upstream.body,MAX_EVIDENCE_BYTES);
      if(!bytes || !bytes.byteLength)return json({code:"INVALID_IMAGE_RESPONSE"},{status:502});
      responseBody=bytes;
    } else if(handover){
      const contentType=upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      if(contentType!=="application/json" || (upstream.ok && upstream.status!==200))return handoverJson("INVALID_HANDOVER_RESPONSE",502);
      // Next fetch may tee the response; waiting for cancellation of just one branch can stall.
      const bytes=await readLimitedBytes(upstream.body,128*1024,false);
      if(!bytes)return handoverJson("HANDOVER_RESPONSE_TOO_LARGE",502);
      responseBody=new TextDecoder().decode(bytes);
      try {
        const data=JSON.parse(responseBody);
        if(!data || typeof data!=="object" || Array.isArray(data) ||
            (upstream.ok && (typeof data.lotId!=="string" || data.lotId.toLowerCase()!==path[4]?.toLowerCase())))
          return handoverJson("INVALID_HANDOVER_RESPONSE",502);
      } catch { return handoverJson("INVALID_HANDOVER_RESPONSE",502); }
    } else if(evidence || emailOtp){
      const bytes=await readLimitedBytes(upstream.body,MAX_EVIDENCE_BYTES);
      if(!bytes)return json({code:"EVIDENCE_RESPONSE_TOO_LARGE"},{status:502});
      responseBody=new TextDecoder().decode(bytes);
    } else responseBody=await upstream.text();
    const ct = upstream.headers.get("content-type");
    if (ct) resHeaders.set("content-type", ct);
    const etag = upstream.headers.get("etag");
    if (etag) resHeaders.set("ETag", etag);
    const reqId = upstream.headers.get("x-request-id");
    if (reqId) resHeaders.set("X-Request-Id", reqId);

    if (emailOtp) {
      if (!upstream.ok) return otpJson({code: "OTP_REJECTED"}, upstream.status);
      try {
        const data = JSON.parse(responseBody as string);
        if (otpRequest) {
          if (upstream.status !== 202 || data.status !== "ACCEPTED" ||
              typeof data.challengeId !== "string" || !new RegExp("^" + UUID_SEGMENT + "$").test(data.challengeId) ||
              data.expiresInSeconds !== 300 || data.retryAfterSeconds !== 60) return otpJson({code: "OTP_UNAVAILABLE"}, 502);
          return otpJson({status: data.status, challengeId: data.challengeId,
            expiresInSeconds: data.expiresInSeconds, retryAfterSeconds: data.retryAfterSeconds}, 202);
        }
        if (upstream.status !== 200 || !isPartnerOtpAuthResponse(data)) return otpJson({code: "OTP_UNAVAILABLE"}, 502);
      } catch { return otpJson({code: "OTP_UNAVAILABLE"}, 502); }
    }
    const setCookies = upstream.headers.getSetCookie();
    for (const cookieStr of setCookies) {
      if (!handover && (!emailOtp || (otpLogin && /^sp_refresh_token=/i.test(cookieStr)))) resHeaders.append("Set-Cookie", rewriteSetCookie(cookieStr));
    }

    return new NextResponse(responseBody, { status: upstream.status, headers: resHeaders });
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
