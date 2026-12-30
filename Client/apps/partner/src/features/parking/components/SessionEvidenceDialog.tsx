"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import {X} from "lucide-react";
import {usePartner,type PartnerSession} from "@/providers/PartnerContext";
import type {EvidenceMeta,EvidenceScope} from "../api/gate-evidence";
import {EvidenceBlobPreview} from "./GateEvidenceDraftPanel";

export function SessionEvidenceDialog({session,scope,onClose}:{session:Pick<PartnerSession,"id"|"plate">;scope:EvidenceScope;onClose:()=>void}){
  const {listEvidenceLive,readEvidenceLive}=usePartner();
  const dialog=useRef<HTMLDialogElement>(null),active=useRef(false),listGeneration=useRef(0);
  const [status,setStatus]=useState<"loading"|"ready"|"error">("loading"),[error,setError]=useState(""),[images,setImages]=useState<EvidenceMeta[]>([]);
  const [now,setNow]=useState(Date.now);
  const [blobs,setBlobs]=useState<Record<string,Blob>>({}),[loading,setLoading]=useState<string[]>([]),[viewErrors,setViewErrors]=useState<Record<string,string>>({});
  const loadingRef=useRef(new Set<string>());
  const {lotId,operatorId}=scope;const sessionId=session.id;
  const load=useCallback(async()=>{const gen=++listGeneration.current;setStatus("loading");setError("");setImages([]);setBlobs({});setViewErrors({});
    const result=await listEvidenceLive({lotId,operatorId},sessionId);if(!active.current||gen!==listGeneration.current)return;
    if(result.ok){setStatus("ready");setImages(result.data);}else{setStatus("error");setError(result.status===503?"Dịch vụ ảnh bằng chứng chưa khả dụng.":result.message);}},[listEvidenceLive,lotId,operatorId,sessionId]);
  useEffect(()=>{active.current=true;if(dialog.current&&!dialog.current.open)dialog.current.showModal();void load();return()=>{active.current=false;};},[load]);
  useEffect(()=>{const expires=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(expires);},[]);
  useEffect(()=>{const expired=images.filter(image=>Date.parse(image.deleteAfter)<=now).map(image=>image.imageId);if(expired.length)setBlobs(current=>{if(!expired.some(id=>id in current))return current;return Object.fromEntries(Object.entries(current).filter(([id])=>!expired.includes(id)));});},[now,images]);
  async function view(image:EvidenceMeta){const imageId=image.imageId;if(loadingRef.current.has(imageId)||Date.parse(image.deleteAfter)<=Date.now())return;const gen=listGeneration.current;loadingRef.current.add(imageId);setLoading([...loadingRef.current]);setViewErrors(prev=>({...prev,[imageId]:""}));
    try{const result=await readEvidenceLive(scope,session.id,imageId);if(!active.current||gen!==listGeneration.current)return;if(result.ok && Date.parse(image.deleteAfter)>Date.now())setBlobs(prev=>({...prev,[imageId]:result.data}));else if(!result.ok && (result.status===401 || result.status===403)){listGeneration.current++;setBlobs({});setImages([]);setStatus("error");setError(result.message);}else if(!result.ok)setViewErrors(prev=>({...prev,[imageId]:result.status===503||result.status===0?"Chưa tải được ảnh từ máy chủ. Vui lòng thử lại.":result.message}));}
    finally{loadingRef.current.delete(imageId);if(active.current)setLoading([...loadingRef.current]);}}
  return <dialog ref={dialog} aria-labelledby="gate-evidence-title" onCancel={e=>{e.preventDefault();onClose();}} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-3xl overflow-y-auto rounded-xl border bg-surface p-4 text-text-main shadow-xl backdrop:bg-primary-navy/50">
    <div className="flex items-start justify-between gap-2"><h2 id="gate-evidence-title" className="min-w-0 break-words font-title text-lg font-bold">Ảnh vào/ra • {session.plate}</h2><button autoFocus type="button" onClick={onClose} aria-label="Đóng ảnh bằng chứng" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded border"><X className="h-5 w-5"/></button></div>
    <p className="mb-3 text-xs text-text-secondary">#{session.id.slice(0,8)} • Chỉ xem ảnh khi cần đối chiếu; mỗi lượt tải ảnh được ghi nhận.</p>
    {status==="loading"?<p role="status">Đang tải danh sách ảnh…</p>:status==="error"?<><p role="alert" className="text-error">{error}</p><button type="button" onClick={()=>void load()} className="mt-2 min-h-11 rounded border px-3">Tải lại danh sách ảnh</button></>:<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{(["ENTRY","EXIT"] as const).map(direction=>{const image=images.find(i=>i.direction===direction);const expired=image&&Date.parse(image.deleteAfter)<=now;const photo=image&&!expired?blobs[image.imageId]:undefined;return <section key={direction} className="min-w-0 rounded-lg border p-3"><h3 className="font-semibold">Ảnh {direction==="ENTRY"?"vào":"ra"}</h3>{!image?<p className="text-sm text-text-secondary">Chưa có ảnh được lưu.</p>:<><p className="text-xs text-success">Đã lưu • {new Date(image.capturedAt).toLocaleString("vi-VN")}</p><p className="text-xs text-text-secondary">Hạn xem ảnh: {new Date(image.deleteAfter).toLocaleString("vi-VN")}</p>{expired?<><p className="text-sm text-text-secondary">Ảnh đã hết thời hạn hiển thị.</p><button type="button" className="mt-2 min-h-11 rounded border px-3 text-sm" onClick={()=>void load()}>Tải lại danh sách ảnh</button></>:photo?<EvidenceBlobPreview photo={photo} alt={`Ảnh ${direction==="ENTRY"?"vào":"ra"} đã lưu của ${session.plate}`}/>:<button type="button" disabled={loading.includes(image.imageId)} onClick={()=>void view(image)} className="mt-2 min-h-11 rounded border px-3 text-sm">{loading.includes(image.imageId)?"Đang tải ảnh…":`Xem ảnh ${direction==="ENTRY"?"vào":"ra"}`}</button>}{viewErrors[image.imageId]&&<p role="alert" className="text-xs text-error">{viewErrors[image.imageId]}</p>}</>}</section>;})}</div>}
  </dialog>;
}
