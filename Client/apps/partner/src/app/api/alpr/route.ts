import { NextRequest, NextResponse } from "next/server";
import { gatePresentation, parseGateWorkspace } from "@/features/parking/types/gate-workspace";

const BACKEND_BASE = process.env.SMARTPARK_API_URL ?? "http://127.0.0.1:8080";
const ALPR_BASE = process.env.SMARTPARK_ALPR_URL ?? "http://127.0.0.1:8090";
const MAX_ALPR_BODY_BYTES = 5 * 1024 * 1024; // 5 MB

// ALPR emits ordinary Vietnamese plate syntax and an OCR percent score.
// Unsupported forms remain manual; never remove characters or infer a score here.
const SUPPORTED_PLATE = /^[0-9]{2}[A-Z][A-Z0-9]?-?(?:[0-9]{3}\.[0-9]{2}|[0-9]{4,5})$/;

function isUsablePlate(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && SUPPORTED_PLATE.test(value);
}

function isUsableOcrConfidence(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 100;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PARTNER_ROLES = ["OWNER", "MANAGER", "GUARD"] as const;
function json(body: unknown, status: number = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

// The backend validates signature, expiry, active session, portal and lot grant.
// A cookie's or JWT's shape is not authorization; never rotate refresh cookies
// or forward browser credentials to the OCR service.
async function authorizeOcr(bearer: string, lotId: string, role: string, signal: AbortSignal): Promise<number> {
  try {
    const base = new URL(BACKEND_BASE);
    const target = new URL(`/api/v1/partner/lots/${lotId}/workspace`, base);
    if (target.origin !== base.origin || base.username || base.password || !["http:", "https:"].includes(base.protocol)) return 503;
    const headers: Record<string, string> = { authorization: bearer };
    if (process.env.SMARTPARK_STAGING_GATE_ENABLED === "true") {
      const stagingKey = process.env.SMARTPARK_STAGING_ACCESS_TOKEN;
      if (!stagingKey || !/^[a-f0-9]{64}$/.test(stagingKey) || target.protocol !== "https:") return 503;
      headers["X-SmartPark-Staging-Key"] = stagingKey;
    }
    const response = await fetch(target.toString(), { method: "GET", headers, cache: "no-store", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (response.status === 401 || response.status === 403) return response.status;
    if (response.status === 404) return 403;
    if (!response.ok) return 503;
    const workspace = parseGateWorkspace(await response.json(), lotId, role);
    if (!workspace) return 503;
    return gatePresentation(workspace).ocr ? 200 : 403;
  } catch { return 503; }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return json({ detected: false, message: "Yêu cầu cross-site không hợp lệ" }, 403);
  }

  const bearer = request.headers.get("authorization");
  if (!bearer || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(bearer)) {
    return json({ detected: false, message: "Vui lòng đăng nhập cổng đối tác để sử dụng nhận diện biển số AI" }, 401);
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_ALPR_BODY_BYTES) {
    return json(
      { detected: false, message: "Kích thước ảnh vượt giới hạn tối đa 5MB" },
      413
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return json(
      { detected: false, message: "Không thể đọc dữ liệu ảnh gửi lên" },
      400
    );
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_ALPR_BODY_BYTES) {
    return json(
      { detected: false, message: "Kích thước ảnh vượt giới hạn tối đa 5MB" },
      413
    );
  }

  let parsedPayload: { image?: unknown; lotId?: unknown; role?: unknown };
  try {
    parsedPayload = JSON.parse(rawBody) as { image?: unknown; lotId?: unknown; role?: unknown };
  } catch {
    return json(
      { detected: false, message: "Định dạng dữ liệu nhận diện không hợp lệ" },
      400
    );
  }

  if (typeof parsedPayload?.image !== "string" || !parsedPayload.image.startsWith("data:image/")) {
    return json(
      { detected: false, message: "Dữ liệu ảnh gửi lên không đúng định dạng" },
      422
    );
  }

  if (typeof parsedPayload.lotId !== "string" || !UUID.test(parsedPayload.lotId) ||
      typeof parsedPayload.role !== "string" || !PARTNER_ROLES.some(role => role === parsedPayload.role)) {
    return json({ detected: false, message: "Chưa xác nhận bãi xe và vai trò đang sử dụng." }, 400);
  }
  const authorization = await authorizeOcr(bearer, parsedPayload.lotId, parsedPayload.role, request.signal);
  if (authorization !== 200 || request.signal.aborted) {
    const status = authorization !== 200 ? authorization : 503;
    return json({ detected: false, message: "Chưa xác nhận quyền nhận diện biển số cho bãi xe. Bạn vẫn có thể nhập biển số thủ công." }, status);
  }

  try {
    const targetUrl = new URL("/api/v1/alpr/recognize", ALPR_BASE);
    const upstream = await fetch(targetUrl.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: parsedPayload.image }),
      cache: "no-store", redirect: "error", signal: AbortSignal.any([request.signal, AbortSignal.timeout(25000)]),
    });

    const upstreamBody: unknown = await upstream.json();
    if (!upstream.ok) {
      return json(
        {
          detected: false,
          message: "Không thể phân tích biển số từ ảnh này. Bạn vẫn có thể nhập biển số thủ công.",
        },
        upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502
      );
    }

    const upstreamJson = upstreamBody !== null && typeof upstreamBody === "object" && !Array.isArray(upstreamBody)
      ? upstreamBody as Record<string, unknown> : {};
    const plate = isUsablePlate(upstreamJson.plate) ? upstreamJson.plate : null;
    const confidence = isUsableOcrConfidence(upstreamJson.confidence) ? upstreamJson.confidence : null;
    const detected = upstreamJson.detected === true && plate !== null && confidence !== null;

    return json(
      {
        detected,
        plate: detected ? plate : null,
        rawPlate: typeof upstreamJson.rawPlate === "string" ? upstreamJson.rawPlate : undefined,
        confidence: detected ? confidence : null,
        elapsedMs: typeof upstreamJson.elapsedMs === "number" ? upstreamJson.elapsedMs : 0,
        annotatedImage:
          typeof upstreamJson.annotatedImage === "string" ? upstreamJson.annotatedImage : null,
      },
      200
    );
  } catch {
    return json(
      {
        detected: false,
        offline: true,
        message: "Dịch vụ nhận diện biển số AI tạm thời chưa phản hồi. Bạn vẫn có thể nhập biển số thủ công.",
      },
      503
    );
  }
}
