import { NextRequest, NextResponse } from "next/server";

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

function hasValidAuthContext(request: NextRequest): boolean {
  const authHeader = request.headers.get("authorization");
  if (authHeader && /^Bearer\s+[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+$/.test(authHeader.trim())) {
    return true;
  }
  const partnerCookie = request.cookies.get("sp_refresh_partner")?.value;
  if (partnerCookie && partnerCookie.trim().length >= 16) {
    return true;
  }
  return false;
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite.toLowerCase() === "cross-site") {
    return NextResponse.json(
      { detected: false, message: "Yêu cầu cross-site không hợp lệ" },
      { status: 403 }
    );
  }

  if (!hasValidAuthContext(request)) {
    return NextResponse.json(
      { detected: false, message: "Vui lòng đăng nhập cổng đối tác để sử dụng nhận diện biển số AI" },
      { status: 401 }
    );
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_ALPR_BODY_BYTES) {
    return NextResponse.json(
      { detected: false, message: "Kích thước ảnh vượt giới hạn tối đa 5MB" },
      { status: 413 }
    );
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json(
      { detected: false, message: "Không thể đọc dữ liệu ảnh gửi lên" },
      { status: 400 }
    );
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_ALPR_BODY_BYTES) {
    return NextResponse.json(
      { detected: false, message: "Kích thước ảnh vượt giới hạn tối đa 5MB" },
      { status: 413 }
    );
  }

  let parsedPayload: { image?: unknown };
  try {
    parsedPayload = JSON.parse(rawBody) as { image?: unknown };
  } catch {
    return NextResponse.json(
      { detected: false, message: "Định dạng dữ liệu nhận diện không hợp lệ" },
      { status: 400 }
    );
  }

  if (typeof parsedPayload?.image !== "string" || !parsedPayload.image.startsWith("data:image/")) {
    return NextResponse.json(
      { detected: false, message: "Dữ liệu ảnh gửi lên không đúng định dạng" },
      { status: 422 }
    );
  }

  try {
    const targetUrl = new URL("/api/v1/alpr/recognize", ALPR_BASE);
    const upstream = await fetch(targetUrl.toString(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image: parsedPayload.image }),
      cache: "no-store",
    });

    const upstreamBody: unknown = await upstream.json();
    if (!upstream.ok) {
      return NextResponse.json(
        {
          detected: false,
          message: "Không thể phân tích biển số từ ảnh này. Bạn vẫn có thể nhập biển số thủ công.",
        },
        { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502 }
      );
    }

    const upstreamJson = upstreamBody !== null && typeof upstreamBody === "object" && !Array.isArray(upstreamBody)
      ? upstreamBody as Record<string, unknown> : {};
    const plate = isUsablePlate(upstreamJson.plate) ? upstreamJson.plate : null;
    const confidence = isUsableOcrConfidence(upstreamJson.confidence) ? upstreamJson.confidence : null;
    const detected = upstreamJson.detected === true && plate !== null && confidence !== null;

    return NextResponse.json(
      {
        detected,
        plate: detected ? plate : null,
        rawPlate: typeof upstreamJson.rawPlate === "string" ? upstreamJson.rawPlate : undefined,
        confidence: detected ? confidence : null,
        elapsedMs: typeof upstreamJson.elapsedMs === "number" ? upstreamJson.elapsedMs : 0,
        annotatedImage:
          typeof upstreamJson.annotatedImage === "string" ? upstreamJson.annotatedImage : null,
      },
      { status: 200 }
    );
  } catch {
    return NextResponse.json(
      {
        detected: false,
        offline: true,
        message: "Dịch vụ nhận diện biển số AI tạm thời chưa phản hồi. Bạn vẫn có thể nhập biển số thủ công.",
      },
      { status: 503 }
    );
  }
}
