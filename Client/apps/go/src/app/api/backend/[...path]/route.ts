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
  if (!isAllowedPath(cleanRelPath)) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Đường dẫn API không thuộc phạm vi ứng dụng tài xế" },
      { status: 403 }
    );
  }

  let baseUrl: URL;
  let targetUrl: URL;
  try {
    baseUrl = new URL(BACKEND_BASE);
    targetUrl = new URL(`/${cleanRelPath}${request.nextUrl.search}`, baseUrl);
  } catch {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", message: "Không thể phân giải đường dẫn đích" },
      { status: 400 }
    );
  }

  if (targetUrl.origin !== baseUrl.origin || targetUrl.pathname !== `/${cleanRelPath}`) {
    return NextResponse.json(
      { code: "FORBIDDEN", message: "Phát hiện đường dẫn vượt phạm vi cho phép" },
      { status: 403 }
    );
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader && Number(contentLengthHeader) > MAX_BODY_BYTES) {
    return NextResponse.json(
      { code: "VALIDATION_ERROR", message: "Kích thước dữ liệu gửi lên vượt giới hạn cho phép" },
      { status: 413 }
    );
  }

  // Staging perimeter is a server-to-server credential, never a browser header.
  const stagingEnabled = process.env.SMARTPARK_STAGING_GATE_ENABLED === "true";
  const stagingKey = process.env.SMARTPARK_STAGING_ACCESS_TOKEN;
  if (stagingEnabled && (!stagingKey || !/^[a-f0-9]{64}$/.test(stagingKey) ||
      targetUrl.protocol !== "https:" || baseUrl.username || baseUrl.password)) {
    return NextResponse.json({ code: "STAGING_UNAVAILABLE" }, { status: 503 });
  }
  const forwardHeaders = new Headers();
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
        return NextResponse.json(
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
      ...(stagingEnabled ? { redirect: "error" as const } : {}),
    });

    const respText = await upstream.text();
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
    return NextResponse.json(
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
