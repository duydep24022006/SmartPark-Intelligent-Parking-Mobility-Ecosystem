// Authenticated lot/session-scoped evidence. No storage URLs, browser credentials or persistence.
export const MAX_EVIDENCE_BYTES = 512 * 1024;
export type EvidenceDirection = "ENTRY" | "EXIT";
export type EvidenceScope = { lotId: string; operatorId: string };
export type EvidenceMeta = { imageId: string; direction: EvidenceDirection; capturedAt: string; deleteAfter: string; status: "READY" };
export type EvidenceResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string };
export const isUuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const normalizeEvidencePlate = (value: string) => value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
const validMeta = (m: unknown): m is EvidenceMeta => {
  if (!m || typeof m !== "object") return false;
  const value = m as Partial<EvidenceMeta>;
  return isUuid(value.imageId) && (value.direction === "ENTRY" || value.direction === "EXIT") && value.status === "READY" &&
    typeof value.capturedAt === "string" && Number.isFinite(Date.parse(value.capturedAt)) &&
    typeof value.deleteAfter === "string" && Number.isFinite(Date.parse(value.deleteAfter));
};
export const evidenceFailure = <T>(status: number, message?: string): EvidenceResult<T> => ({ ok: false, status, message: message ?? (
  status === 403 ? "Bạn không có quyền xem hoặc lưu ảnh của phiên này." : status === 401 ? "Phiên đăng nhập đã thay đổi. Vui lòng kiểm tra lại." :
  status === 409 ? "Ảnh hoặc yêu cầu xung đột với ảnh đã lưu. Kiểm tra ảnh hiện có trước khi thử lại." :
  status === 422 ? "Ảnh hoặc thời hạn gắn ảnh không hợp lệ. Không thực hiện lại lượt xe chỉ để lưu ảnh." :
  status === 429 ? "Có quá nhiều yêu cầu ảnh. Vui lòng chờ rồi thử lại đúng ảnh này." :
  status === 413 ? "Ảnh vượt giới hạn 512 KiB." : status === 404 ? "Ảnh hoặc phiên không còn khả dụng." :
  status === 503 || status === 0 ? "Chưa xác nhận được ảnh đã lưu. Hãy thử lại đúng ảnh và yêu cầu này." : "Không thể xác nhận dữ liệu ảnh từ máy chủ."
) });
const pathFor = (scope: EvidenceScope, sessionId: string) => `/api/backend/api/v1/partner/lots/${encodeURIComponent(scope.lotId)}/sessions/${encodeURIComponent(sessionId)}/evidence`;
const validTarget = (scope: EvidenceScope, sessionId: string) => isUuid(scope.lotId) && isUuid(sessionId) && Boolean(scope.operatorId);
function requestHeaders(token: string) { return new Headers({ Authorization: `Bearer ${token}` }); }

export async function listGateEvidence(token: string, scope: EvidenceScope, sessionId: string): Promise<EvidenceResult<EvidenceMeta[]>> {
  if (!validTarget(scope,sessionId)) return evidenceFailure(400);
  try {
    const res=await fetch(pathFor(scope,sessionId),{headers:requestHeaders(token),credentials:"same-origin",cache:"no-store",redirect:"error"});
    if (!res.ok) return evidenceFailure(res.status);
    const data: unknown=await res.json();
    if (!Array.isArray(data) || !data.every(validMeta) || new Set(data.map(m=>m.direction)).size!==data.length) return evidenceFailure(502);
    return {ok:true,data};
  } catch { return evidenceFailure(0); }
}
export async function uploadGateEvidence(token: string, scope: EvidenceScope, sessionId: string, direction: EvidenceDirection, photo: Blob, requestId: string): Promise<EvidenceResult<EvidenceMeta>> {
  if (!validTarget(scope,sessionId) || !isUuid(requestId) || photo.type!=="image/jpeg" || photo.size<=0 || photo.size>MAX_EVIDENCE_BYTES) return evidenceFailure(400);
  try {
    const headers=requestHeaders(token);headers.set("Content-Type","image/jpeg");headers.set("Idempotency-Key",requestId);
    const res=await fetch(`${pathFor(scope,sessionId)}/${direction}`,{method:"POST",headers,body:photo,credentials:"same-origin",cache:"no-store",redirect:"error"});
    if (!res.ok) {
      // Only the documented status/code pair changes guidance; never display raw provider errors.
      if(res.status===409){const error=await res.json().catch(()=>null);if(error?.code==="QUOTA_EXCEEDED")return evidenceFailure(409,"Kho ảnh đã đạt giới hạn lưu trữ. Liên hệ quản lý bãi; không thực hiện lại lượt xe.");}
      return evidenceFailure(res.status);
    }
    const data: unknown=await res.json();
    if ((res.status!==201 && res.status!==200) || !validMeta(data) || data.direction!==direction) return evidenceFailure(502);
    return {ok:true,data};
  } catch { return evidenceFailure(0); }
}
export async function readGateEvidence(token: string, scope: EvidenceScope, sessionId: string, imageId: string): Promise<EvidenceResult<Blob>> {
  if (!validTarget(scope,sessionId) || !isUuid(imageId)) return evidenceFailure(400);
  try {
    const headers=requestHeaders(token);headers.set("Accept","image/jpeg");
    const res=await fetch(`${pathFor(scope,sessionId)}/${imageId}/content`,{headers,credentials:"same-origin",cache:"no-store",redirect:"error"});
    if (!res.ok) return evidenceFailure(res.status);
    if (res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="image/jpeg") return evidenceFailure(502);
    const photo=await res.blob();
    if (photo.size<=0 || photo.size>MAX_EVIDENCE_BYTES) return evidenceFailure(502);
    return {ok:true,data:photo};
  } catch { return evidenceFailure(0); }
}

/** Convert the scanner's transient JPEG to bounded bytes; never keep data URLs in state/storage. */
export async function prepareGatePhoto(dataUrl: string): Promise<Blob> {
  const prefix="data:image/jpeg;base64,";
  if (!dataUrl.startsWith(prefix) || dataUrl.length>12*1024*1024) throw new Error("Ảnh không hợp lệ hoặc quá lớn.");
  const decoded=atob(dataUrl.slice(prefix.length));
  const bytes=new Uint8Array(decoded.length);for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i);
  if(bytes.length<4 || bytes[0]!==255 || bytes[1]!==216) throw new Error("Ảnh JPEG không hợp lệ.");
  const raw=new Blob([bytes],{type:"image/jpeg"});
  const image=await createImageBitmap(raw);
  try {
    const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");if(!ctx)throw new Error("Không thể nén ảnh.");
    const base=Math.min(1,1280/Math.max(image.width,image.height));
    // Always decode and re-encode, including a low-entropy JPEG already under the byte limit.
    // 1280x1280 stays below the backend dimension and pixel limits; aim for 200 KiB.
    let fallback:Blob|null=null;
    for(const scale of [base,base*0.75,base*0.55]){
      canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for(const quality of [0.82,0.65]){
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
        if(blob && blob.size<=200*1024)return blob;
        if(blob && blob.size<=MAX_EVIDENCE_BYTES && (!fallback || blob.size<fallback.size))fallback=blob;
      }
    }
    if(fallback)return fallback;
    throw new Error("Ảnh vẫn vượt 512 KiB. Chụp lại hoặc chọn ảnh nhỏ hơn.");
  } finally {image.close();}
}
