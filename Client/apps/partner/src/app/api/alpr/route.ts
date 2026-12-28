import { NextRequest, NextResponse } from "next/server";

const ALPR_BASE = process.env.SMARTPARK_ALPR_URL ?? "http://127.0.0.1:8090";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const body = await request.text();
    const upstream = await fetch(`${ALPR_BASE}/api/v1/alpr/recognize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      cache: "no-store",
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: { "content-type": "application/json" },
    });
  } catch {
    return NextResponse.json(
      {
        detected: false,
        offline: true,
        message: "Dịch vụ AI ALPR cục bộ (:8090) chưa chạy. Bạn vẫn có thể nhập biển số thủ công.",
      },
      { status: 503 }
    );
  }
}
