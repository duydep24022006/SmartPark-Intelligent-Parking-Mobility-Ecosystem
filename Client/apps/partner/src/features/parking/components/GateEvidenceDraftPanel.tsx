"use client";
import { useEffect,useState } from "react";
import Image from "next/image";
import type { useGateEvidence } from "../hooks/useGateEvidence";

export function EvidenceBlobPreview({ photo, alt }: {photo:Blob;alt:string}){
  const [url,setUrl]=useState<string|null>(null);
  useEffect(()=>{const object=URL.createObjectURL(photo);setUrl(object);return()=>URL.revokeObjectURL(object);},[photo]);
  return url?<Image src={url} alt={alt} unoptimized width={640} height={480} className="max-h-56 w-full object-contain rounded-md border border-border-default bg-surface-bg"/>:null;
}

type EvidenceFlow=ReturnType<typeof useGateEvidence>;
export function GateEvidenceDraftPanel({flow,busy}:{flow:EvidenceFlow;busy:boolean}){
 const {authorized,preparing,notice,draft,pending,normalizedPlate}=flow;
 const blocked=pending?.state==="uploading"||pending?.state==="failed";
 return <section aria-label="Ảnh bằng chứng chưa lưu" className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-default bg-surface p-3 text-sm">
  <h3 className="font-semibold text-primary-navy">Ảnh bằng chứng (tùy chọn)</h3>
  {!authorized?<p className="text-xs text-text-secondary">Chưa có kết nối hoặc quyền lưu ảnh. Vẫn có thể xử lý cổng theo quy trình hiện tại.</p>:preparing?<p role="status" className="text-xs">Đang chuẩn bị ảnh…</p>:draft?<>
    <EvidenceBlobPreview key={draft.requestId} photo={draft.photo} alt="Ảnh bằng chứng chưa lưu"/>
    <p className="break-words text-xs text-text-secondary">{draft.confirmedPlate===normalizedPlate&&normalizedPlate?`Đã xác nhận ảnh cho biển số ${normalizedPlate}; sẽ lưu sau khi máy chủ xác nhận phiên.`:"Ảnh mới chỉ ở bộ nhớ tạm. Kiểm tra biển số rồi xác nhận ảnh trước khi xử lý cổng."}</p>
    <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||blocked||!normalizedPlate||draft.confirmedPlate===normalizedPlate} onClick={flow.confirmDraft} className="min-h-11 rounded-md bg-primary-navy px-3 text-xs text-white disabled:opacity-50">{draft.confirmedPlate===normalizedPlate?"Ảnh đã xác nhận":`Xác nhận ảnh cho ${normalizedPlate||"xe"}`}</button><button type="button" disabled={busy} onClick={flow.discardDraft} className="min-h-11 rounded-md border px-3 text-xs">Bỏ ảnh tạm</button></div>
  </>:<p className="text-xs text-text-secondary">Chưa có ảnh tạm. Chụp hoặc tải ảnh ở camera phía trên. Có thể xử lý xe không kèm ảnh.</p>}
  {blocked&&<p className="text-xs text-warning-text">Xử lý ảnh đang chờ trước khi xác nhận một ảnh mới; thao tác cổng vẫn hoạt động.</p>}
  {notice&&<p role="status" className="text-xs text-warning-text">{notice}</p>}
  <p className="text-[11px] text-text-secondary">Ảnh mới cần gắn trong 15 phút sau lượt vào/ra. Ảnh chưa lưu sẽ mất khi đổi bãi hoặc rời trang.</p>
 </section>;
}
export function GateEvidenceUploadStatus({flow,onView}:{flow:EvidenceFlow;onView?: (session:{id:string;plate:string})=>void}){
 const p=flow.pending;if(!p&&!flow.commitNotice)return null;
 return <>{flow.commitNotice&&<p role="status" className="rounded-lg border border-warning p-3 text-sm text-warning-text">{flow.commitNotice}</p>}{p&&<section aria-label="Kết quả lưu ảnh" className="flex min-w-0 flex-col gap-2 rounded-lg border border-border-default bg-surface p-3 text-sm">
  <p className="font-semibold break-words">Ảnh {p.direction==="ENTRY"?"vào":"ra"} • {p.plate} • #{p.sessionId.slice(0,8)}</p>
  <p role={p.state==="failed"?"alert":"status"} className={p.state==="failed"?"text-warning-text":p.state==="saved"?"text-success":"text-text-secondary"}>{p.message}</p>
  {p.state==="failed"&&<button type="button" disabled={!flow.authorized} onClick={flow.retry} className="min-h-11 rounded-md bg-primary-navy px-3 text-xs text-white disabled:opacity-50">Thử lưu lại đúng ảnh này</button>}
  {p.state==="saved"&&onView&&flow.authorized&&<button type="button" onClick={()=>onView({id:p.sessionId,plate:p.plate})} className="min-h-11 rounded-md border px-3 text-xs">Xem ảnh phiên này</button>}
  {p.state!=="uploading"&&<button type="button" onClick={flow.clearPending} className="min-h-11 rounded-md border px-3 text-xs">{p.state==="failed"?"Bỏ ảnh chưa lưu":"Đóng thông báo ảnh"}</button>}
 </section>}</>;
}
