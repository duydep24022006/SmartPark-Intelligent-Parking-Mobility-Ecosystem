import { NextRequest, NextResponse } from "next/server";

const ALPR_BASE = process.env.SMARTPARK_ALPR_URL ?? "http://127.0.0.1:8090";
const MAX_ALPR_BODY_BYTES = 5 * 1024 * 1024; // 5 MB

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

    const upstreamJson = (await upstream.json()) as Record<string, unknown>;
    if (!upstream.ok) {
      return NextResponse.json(
        {
          detected: false,
          message: "Không thể phân tích biển số từ ảnh này. Bạn vẫn có thể nhập biển số thủ công.",
        },
        { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502 }
      );
    }

    return NextResponse.json(
      {
        detected: Boolean(upstreamJson.detected),
        plate: typeof upstreamJson.plate === "string" ? upstreamJson.plate : null,
        rawPlate: typeof upstreamJson.rawPlate === "string" ? upstreamJson.rawPlate : undefined,
        confidence: typeof upstreamJson.confidence === "number" ? upstreamJson.confidence : 0,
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
