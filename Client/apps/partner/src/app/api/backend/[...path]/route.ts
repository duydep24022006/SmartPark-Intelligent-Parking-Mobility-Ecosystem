import { NextRequest, NextResponse } from "next/server";
import { partnerOtpEnabled, configuredPartnerOtpOrigins } from "@/features/identity/partner-otp-config";
import { parseReport, rangeDays } from "@/features/reports/activity-report";
import { isPartnerOtpAuthResponse } from "@/features/identity/partner-otp-api";
import { parseWalkInBaseEstimate } from "@/features/parking/api/walk-in-base-estimate";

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
  const walkInQr = /^api\/v1\/partner\/lots\/[^/]+\/walk-in-entry(?:-qr)?(?:\/|$)/i.test(cleanRelPath);
  const exactWalkInQr = /^api\/v1\/partner\/lots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:walk-in-entry-qr\/verify|walk-in-entry\/confirm)$/.test(cleanRelPath);
  const gateDirectory = /^api\/v1\/partner\/lots\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/walk-in-entry\/gates$/.test(cleanRelPath);
  const captureNamespace = /^api\/v1\/partner\/lots\/[^/]+\/gates\/[^/]+\/walk-in-entry-evidence(?:\/|$)/i.test(cleanRelPath);
  const canonicalUuidSegment = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
  const captureRoute = new RegExp(`^api/v1/partner/lots/(${canonicalUuidSegment})/gates/(${canonicalUuidSegment})/walk-in-entry-evidence(?:/(${canonicalUuidSegment}))?$`).exec(cleanRelPath);
  const captureUpload = Boolean(captureRoute && !captureRoute[3]);
  const estimateNamespace=/^api\/v1\/partner\/lots\/[^/]+\/sessions\/[^/]+\/walk-in-base-estimate(?:\/|$)/i;
  const privateEstimate=estimateNamespace.test(cleanRelPath)||estimateNamespace.test(pathWithoutMatrixParams);
  const estimateRoute=new RegExp(`^api/v1/partner/lots/(${canonicalUuidSegment})/sessions/(${canonicalUuidSegment})/walk-in-base-estimate$`).exec(cleanRelPath);
  const privateWalkIn = walkInQr || captureNamespace || privateEstimate;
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

  const reportNamespace=/^api\/v1\/partner\/lots\/[^/]+\/reports(?:\/|$)/i.test(pathWithoutMatrixParams);
  const reportRoute=/^api\/v1\/partner\/lots\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/reports\/activity$/.exec(cleanRelPath);
  const report=reportRoute!==null;
  const reportError=(code:string,status:number)=>NextResponse.json({code},{status,headers:{"Cache-Control":"no-store"}});
  const params=request.nextUrl.searchParams;
  const reportRange={from:params.get("from")??"",to:params.get("to")??""};
  if(reportNamespace){
    if(!report)return reportError("VALIDATION_ERROR",400);
    if(request.method!=="GET")return reportError("METHOD_NOT_ALLOWED",405);
    if(params.size!==2||params.getAll("from").length!==1||params.getAll("to").length!==1||!rangeDays(reportRange))
      return reportError("VALIDATION_ERROR",400);
    const authorization=request.headers.get("authorization");
    if(!authorization||!/^Bearer [A-Za-z0-9._~+\/-]+={0,2}$/.test(authorization))return reportError("AUTH_REQUIRED",401);
    const length=request.headers.get("content-length");
    if(request.body!==null||(length!==null&&length!=="0")||request.headers.has("transfer-encoding"))
      return reportError("VALIDATION_ERROR",400);
    const site=request.headers.get("sec-fetch-site");
    if(site!==null&&site!=="same-origin")return reportError("FORBIDDEN",403);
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
    if(!evidence && !emailOtp && !privateWalkIn && !handover && !report)return NextResponse.json(body,init);
    const headers=new Headers(init.headers);headers.set("Cache-Control","no-store");
    return NextResponse.json(body,{...init,headers});
  };
  if(privateEstimate){
    if(!estimateRoute||request.nextUrl.search)return json({code:"VALIDATION_ERROR"},{status:400});
    if(request.method!=="GET")return json({code:"METHOD_NOT_ALLOWED"},{status:405});
    const authorization=request.headers.get("authorization");
    if(!authorization||!/^Bearer [A-Za-z0-9._~+\/-]+={0,2}$/.test(authorization))return json({code:"AUTH_REQUIRED"},{status:401});
    const length=request.headers.get("content-length");
    if(request.body!==null||(length!==null&&length!=="0")||request.headers.has("transfer-encoding"))
      return json({code:"VALIDATION_ERROR"},{status:400});
    const site=request.headers.get("sec-fetch-site");
    if(site!==null&&site!=="same-origin")return json({code:"FORBIDDEN"},{status:403});
  }
  if (walkInQr) {
    if ((!exactWalkInQr && !gateDirectory) || request.nextUrl.search) return json({code:"VALIDATION_ERROR"},{status:400});
    if (request.method!==(gateDirectory?"GET":"POST")) return json({code:"METHOD_NOT_ALLOWED"},{status:405});
    if (!request.headers.get("authorization")) return json({code:"AUTH_REQUIRED"},{status:401});
    const site=request.headers.get("sec-fetch-site");
    if(site!==null && site!=="same-origin")return json({code:"FORBIDDEN"},{status:403});
    if(!gateDirectory && request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
      return json({code:"UNSUPPORTED_MEDIA_TYPE"},{status:415});
  }
  if (captureNamespace) {
    if(!captureRoute || request.nextUrl.search)return json({code:"VALIDATION_ERROR"},{status:400});
    if(request.method!==(captureUpload?"POST":"GET"))return json({code:"METHOD_NOT_ALLOWED"},{status:405});
    if(!request.headers.get("authorization"))return json({code:"AUTH_REQUIRED"},{status:401});
    const site=request.headers.get("sec-fetch-site");
    if(site!==null&&site!=="same-origin")return json({code:"FORBIDDEN"},{status:403});
    if(captureUpload){
      if(request.headers.get("content-type")?.trim().toLowerCase()!=="image/jpeg")
        return json({code:"UNSUPPORTED_MEDIA_TYPE"},{status:415});
      const key=request.headers.get("idempotency-key"),plate=request.headers.get("x-actual-plate"),type=request.headers.get("x-vehicle-type");
      if(!key||!new RegExp("^"+canonicalUuidSegment+"$").test(key)||!plate||!/^[A-Z0-9]{5,15}$/.test(plate)||
         !type||!["CAR","MOTORBIKE","BICYCLE","EBIKE","TRUCK"].includes(type))return json({code:"VALIDATION_ERROR"},{status:400});
    }
  }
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
  if (contentLengthHeader && Number(contentLengthHeader) > (binaryUpload || captureUpload ? MAX_EVIDENCE_BYTES : captureNamespace || gateDirectory || privateEstimate ? 0 : walkInQr ? 2048 : MAX_BODY_BYTES)) {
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
  if ((privateWalkIn || report) && (baseUrl.username || baseUrl.password)) return json({code:"DEPENDENCY_UNAVAILABLE"},{status:503});
  const forwardHeaders = new Headers();
  if (stagingEnabled && stagingKey) forwardHeaders.set("X-SmartPark-Staging-Key", stagingKey);
  for (const name of ((report || privateEstimate) ? ["authorization"] : ["authorization", "content-type", "if-match", "idempotency-key", "x-request-id"])) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  if(captureUpload){
    forwardHeaders.set("x-actual-plate",request.headers.get("x-actual-plate")!);
    forwardHeaders.set("x-vehicle-type",request.headers.get("x-vehicle-type")!);
  }
  if (emailOtp) {
    forwardHeaders.delete("authorization");
    if (otpOrigin) forwardHeaders.set("Origin", otpOrigin);
    if (otpSite) forwardHeaders.set("Sec-Fetch-Site", otpSite);
  }
  const rawCookie = emailOtp || privateWalkIn || handover || report ? null : request.headers.get("cookie");
  if (rawCookie) {
    const match = rawCookie.match(/(?:^|;\s*)sp_refresh_partner=([^;]+)/);
    if (match) {
      forwardHeaders.set("cookie", `sp_refresh_token=${match[1]}`);
    }
  }

  try {
    let body: string | ArrayBuffer | undefined;
    let expectedPhoto: Record<string, unknown> | null=null;
    if (binaryUpload || captureUpload) {
      const bytes=await readLimitedBytes(request.body,MAX_EVIDENCE_BYTES);
      if(!bytes)return json({code:"PAYLOAD_TOO_LARGE"},{status:413});
      if(!bytes.byteLength)return json({code:"VALIDATION_ERROR"},{status:400});
      body=bytes;
    } else if (walkInQr && !gateDirectory) {
      const bytes=await readLimitedBytes(request.body,2048);
      if(!bytes)return json({code:"PAYLOAD_TOO_LARGE"},{status:413});
      body=bytes;
      if(cleanRelPath.endsWith("/walk-in-entry/confirm")){
        try {
          const data=JSON.parse(new TextDecoder().decode(bytes));
          if(data && typeof data==="object" && !Array.isArray(data) && data.evidenceState==="VERIFIED_CAPTURE")expectedPhoto=data;
        } catch { /* backend rejects malformed request */ }
      }
    } else if (captureNamespace || gateDirectory || privateEstimate) {
      if(request.body){
        const bytes=await readLimitedBytes(request.body,0);
        if(!bytes)return json({code:"VALIDATION_ERROR"},{status:400});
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
      ...(stagingEnabled || evidence || emailOtp || privateWalkIn || handover || report ? { redirect: "error" as const } : {}),
    });

    const resHeaders = new Headers();
    if(evidence || emailOtp || privateWalkIn || handover || report)resHeaders.set("Cache-Control","no-store");
    let responseBody: string | ArrayBuffer;
    if(privateEstimate){
      const error=(code:string,status:number)=>json({code},{status});
      if(upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
        return error("INVALID_ESTIMATE_RESPONSE",502);
      const bytes=await readLimitedBytes(upstream.body,4096,false);
      if(!bytes)return error("INVALID_ESTIMATE_RESPONSE",502);
      try {
        const data:unknown=JSON.parse(new TextDecoder().decode(bytes));
        if(!data||typeof data!=="object"||Array.isArray(data))return error("INVALID_ESTIMATE_RESPONSE",502);
        if(!upstream.ok)return upstream.status>=400&&upstream.status<=599
          ?error("ESTIMATE_UNAVAILABLE",upstream.status):error("INVALID_ESTIMATE_RESPONSE",502);
        const result=estimateRoute&&parseWalkInBaseEstimate(data,estimateRoute[1]??"",estimateRoute[2]??"");
        return upstream.status===200&&result?json(result,{status:200}):error("INVALID_ESTIMATE_RESPONSE",502);
      }catch{return error("INVALID_ESTIMATE_RESPONSE",502);}
    } else if(privateWalkIn){
      if(!upstream.body || upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
        return json({code:"INVALID_QR_RESPONSE"},{status:502});
      const bytes=gateDirectory?await readLimitedBytes(upstream.body,65536,false):await readLimitedBytes(upstream.body,4096);
      if(!bytes)return json({code:"INVALID_QR_RESPONSE"},{status:502});
      responseBody=new TextDecoder().decode(bytes);
      try {
        const value: unknown = JSON.parse(responseBody);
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
        const instant = (v: unknown) => epochMicros(v) !== null;
        const uuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
        const verifyQr = cleanRelPath.endsWith("/verify");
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
        const captured=epochMicros(data.capturedAt),expires=epochMicros(data.expiresAt);
        const validCapture=upstream.status===200 && Object.keys(data).length===4 && uuid(data.claimId) &&
          captured!==null && expires!==null && expires>captured && expires-captured<=900_000_000 &&
          typeof data.state==="string" && (captureUpload?["READY_FOR_CONFIRMATION","ATTACHED"]:
            ["AWAITING_STORAGE","READY_FOR_CONFIRMATION","ATTACHED","EXPIRED"]).includes(data.state);
        const gateIds=new Set<string>(),gateCodes=new Set<string>();
        const validGates=Array.isArray(data.gates) && data.gates.length<=256 && data.gates.every((value:unknown)=>{
          if(!value||typeof value!=="object"||Array.isArray(value))return false;
          const g=value as Record<string,unknown>;
          if(Object.keys(g).length!==3||!uuid(g.gateId)||typeof g.code!=="string"||!g.code.trim()||
            g.code.length>30||/[\x00-\x1f\x7f-\x9f]/.test(g.code)||(g.direction!=="ENTRY"&&g.direction!=="BOTH")||
            gateIds.has(g.gateId)||gateCodes.has(g.code))return false;
          gateIds.add(g.gateId);gateCodes.add(g.code);return true;
        });
        const validDirectory=upstream.status===200 && Object.keys(data).length===5 && data.lotId===path[4] &&
          typeof data.entryConfigured==="boolean" && typeof data.ocrConfigured==="boolean" &&
          typeof data.photoMode==="string" && ["PHOTO_REQUIRED","NO_CAMERA","PHOTO_UNAVAILABLE","UNKNOWN"].includes(data.photoMode) &&
          validGates && (!data.entryConfigured || (gateIds.size>0 && ["PHOTO_REQUIRED","NO_CAMERA"].includes(data.photoMode))) &&
          (!data.ocrConfigured || (data.entryConfigured && data.photoMode==="PHOTO_REQUIRED"));
        const valid = upstream.ok
          ? gateDirectory ? validDirectory : captureNamespace ? validCapture : data.lotId === path[4] && (verifyQr
            ? upstream.status === 200 && Object.keys(data).length === 2 && instant(data.expiresAt)
            : (upstream.status === 201 || upstream.status === 200) && Object.keys(data).length === (expectedPhoto?15:14) &&
              uuid(data.sessionId) && uuid(data.gateId) && uuid(data.tariffId) &&
              typeof data.plate === "string" && /^[A-Z0-9]{5,15}$/.test(data.plate) &&
              typeof data.vehicleType === "string" && ["CAR","MOTORBIKE","BICYCLE","EBIKE","TRUCK"].includes(data.vehicleType) &&
              typeof data.tariffVersion === "number" && Number.isSafeInteger(data.tariffVersion) && data.tariffVersion > 0 &&
              instant(data.entryAt) && (expectedPhoto
                ? data.evidenceState==="VERIFIED_CAPTURE" && uuid(data.evidenceClaimId) && data.evidenceClaimId===expectedPhoto.evidenceClaimId &&
                  data.gateId===expectedPhoto.gateId && data.vehicleType===expectedPhoto.actualVehicleType &&
                  typeof expectedPhoto.actualPlate==="string" && data.plate===expectedPhoto.actualPlate.toUpperCase().replace(/[^A-Z0-9]/g,"")
                : data.evidenceState==="MISSING_MANUAL") && data.pricingStatus === "PENDING_CALCULATION" &&
              data.totalFee === null && data.paymentAuthorized === false && data.exitAuthorized === false &&
              data.idempotentReplay === (upstream.status === 200))
          : validError;
        if (!valid) return json({code:"INVALID_QR_RESPONSE"},{status:502});
        responseBody = JSON.stringify(!upstream.ok && (captureNamespace || gateDirectory || expectedPhoto)
          ? {code:typeof data.code==="string"?data.code:upstream.status===404?"NOT_FOUND":"DEPENDENCY_UNAVAILABLE"} : data);
      } catch { return json({code:"INVALID_QR_RESPONSE"},{status:502}); }
    } else if(binaryContent && upstream.ok){
      const contentType=upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
      const length=upstream.headers.get("content-length");
      if(contentType!=="image/jpeg" || (length && Number(length)>MAX_EVIDENCE_BYTES))return json({code:"INVALID_IMAGE_RESPONSE"},{status:502});
      const bytes=await readLimitedBytes(upstream.body,MAX_EVIDENCE_BYTES);
      if(!bytes || !bytes.byteLength)return json({code:"INVALID_IMAGE_RESPONSE"},{status:502});
      responseBody=bytes;
    } else if(report){
      if(!upstream.ok)return reportError(upstream.status===401?"AUTH_REQUIRED":upstream.status===403?"FORBIDDEN":"REPORT_UNAVAILABLE",upstream.status);
      if(upstream.status!==200||upstream.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")
        return reportError("INVALID_REPORT_RESPONSE",502);
      const bytes=await readLimitedBytes(upstream.body,64*1024,false);
      if(!bytes)return reportError("INVALID_REPORT_RESPONSE",502);
      try {
        const decoded=parseReport(JSON.parse(new TextDecoder().decode(bytes)),reportRoute![1]!,reportRange);
        if(!decoded)return reportError("INVALID_REPORT_RESPONSE",502);
        return NextResponse.json(decoded,{status:200,headers:{"Cache-Control":"no-store"}});
      }catch{return reportError("INVALID_REPORT_RESPONSE",502);}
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
      if (!privateWalkIn && !handover && !report && (!emailOtp || (otpLogin && /^sp_refresh_token=/i.test(cookieStr)))) resHeaders.append("Set-Cookie", rewriteSetCookie(cookieStr));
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
