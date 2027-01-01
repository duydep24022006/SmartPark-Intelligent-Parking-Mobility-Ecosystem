"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {usePartner} from "@/providers/PartnerContext";
import {EvidenceBlobPreview} from "../components/GateEvidenceDraftPanel";
import {normalizeEvidencePlate,prepareGatePhoto} from "../api/gate-evidence";
import {walkInEntryUiEnabled,ordinaryQr,vehicleTypes,type VehicleType,type WalkInScope,type WalkInAction,type WalkInResult,
  type GateDirectory,type Claim,type Verified,type Confirmed,type ConfirmCommand} from "../api/walk-in-entry";

const Scanner=dynamic(()=>import("@smartpark/ui").then(m=>m.LiveCameraScanner),{ssr:false});
const labels:Record<VehicleType,string>={CAR:"Ô tô",MOTORBIKE:"Xe máy",BICYCLE:"Xe đạp",EBIKE:"Xe điện",TRUCK:"Xe tải"};
type CaptureAttempt={requestId:string;gateId:string;plate:string;vehicleType:VehicleType;photo:Blob;meta:Claim|null;proofValid:boolean};
type ConfirmAttempt={requestId:string;command:ConfirmCommand;definitive:boolean;unknownSeen:boolean};
const inputClass="min-h-11 w-full rounded-md border border-border-strong bg-surface px-3 text-sm";
const buttonClass="min-h-11 rounded-lg border border-border-strong bg-surface px-3 text-sm font-semibold disabled:opacity-50";
const primaryClass="min-h-11 rounded-lg bg-primary-navy px-4 text-sm font-semibold text-white disabled:opacity-50";

export default function PartnerWalkInEntryPage(){
  const p=usePartner();
  const operatorId=p.currentUser?.userId??"";
  const authorized=walkInEntryUiEnabled&&p.backendConnected&&!p.offlineMode&&p.loadState.lots==="ready"&&p.currentLot.id===p.selectedLotId&&
    Boolean(operatorId)&&Boolean(p.currentUser?.grants.some(g=>g.lotId===p.selectedLotId&&g.role===p.role));
  const scopeKey=JSON.stringify([operatorId,p.selectedLotId,p.role,p.gateWorkspaceRevision,authorized]);
  return <main className="min-h-screen bg-surface-bg text-text-main">
    <header className="flex flex-wrap items-center justify-between gap-2 bg-primary-navy p-4 text-white">
      <Link href="/gate/simulator" className="min-h-11 font-semibold">← Quay về cổng</Link>
      <h1 className="text-lg font-bold">Vào bãi bằng QR Go</h1>
    </header>
    <div className="mx-auto flex max-w-5xl flex-col gap-4 p-4">
      {!walkInEntryUiEnabled?<p role="status" className="rounded-xl border bg-surface p-4">Tính năng chưa được bật.</p>:<>
        <label className="block rounded-xl border bg-surface p-3 text-sm">Bãi đang vận hành
          <select aria-label="Bãi đang vận hành" className={inputClass+" mt-2"} value={p.selectedLotId} onChange={e=>p.setSelectedLotId(e.target.value)}>
            {p.lots.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        {!authorized?<p role="alert" className="rounded-xl border border-warning bg-surface p-4">Cần kết nối trực tuyến và xác nhận quyền tại đúng bãi. Không ghi nhận ngoại tuyến.</p>:
          <WalkInFlow key={scopeKey} scope={{lotId:p.selectedLotId,operatorId,role:p.role}} onRequest={p.walkInEntryRequestLive}
            requestOcr={(image,signal)=>p.requestPlateOcrLive({lotId:p.selectedLotId,operatorId,role:p.role},image,signal)} reloadSessions={p.reloadSessions}/>}
      </>}
    </div>
  </main>;
}

function WalkInFlow({scope,onRequest,requestOcr,reloadSessions}:{
  scope:WalkInScope;
  onRequest:(s:WalkInScope,a:WalkInAction)=>Promise<WalkInResult>;
  requestOcr:(image:string,signal:AbortSignal)=>Promise<Response>;
  reloadSessions:()=>Promise<void>;
}){
  const [directory,setDirectory]=useState<GateDirectory|null>(null),[gateId,setGateId]=useState("");
  const [rawPlate,setRawPlate]=useState(""),[vehicleType,setVehicleType]=useState<VehicleType|"">("");
  const [suggestion,setSuggestion]=useState(""),[cameraChoice,setCameraChoice]=useState<"QR"|"PHOTO">("QR");
  const [qrInput,setQrInput]=useState(""),[verified,setVerified]=useState<{raw:string;meta:Verified;deadline:number}|null>(null);
  const [photo,setPhoto]=useState<Blob|null>(null),[capture,setCapture]=useState<CaptureAttempt|null>(null);
  const [reason,setReason]=useState(""),[physical,setPhysical]=useState(false),[attempt,setAttempt]=useState<ConfirmAttempt|null>(null);
  const [receipt,setReceipt]=useState<Confirmed|null>(null),[busy,setBusy]=useState<string|null>(null),[notice,setNotice]=useState("");
  const [now,setNow]=useState(()=>Date.now()),[tick,setTick]=useState(0),[analysisRevision,setAnalysisRevision]=useState(0);
  const current=useRef(true),sequence=useRef(0),operation=useRef<number|null>(null),photoSeq=useRef(0);
  const plate=normalizeEvidencePlate(rawPlate),validPlate=/^[A-Z0-9]{5,15}$/.test(plate);
  const selected=directory?.gates.find(g=>g.gateId===gateId);
  const configured=directory?.entryConfigured===true&&Boolean(selected);
  const photoRequired=directory?.photoMode==="PHOTO_REQUIRED",noCamera=directory?.photoMode==="NO_CAMERA";
  const locked=busy!==null||attempt!==null||receipt!==null;
  const qrReady=Boolean(verified&&verified.deadline>tick&&Date.parse(verified.meta.expiresAt)>now);
  const captureReady=Boolean(capture?.proofValid&&capture.meta?.state==="READY_FOR_CONFIRMATION"&&capture.gateId===gateId&&capture.plate===plate&&
    capture.vehicleType===vehicleType&&Date.parse(capture.meta.expiresAt)>now);
  const canConfirm=configured&&!locked&&validPlate&&Boolean(vehicleType)&&qrReady&&physical&&
    (photoRequired?captureReady:noCamera&&reason.trim().length>=5&&reason.trim().length<=300);
  const scannerKey=JSON.stringify([gateId,analysisRevision,cameraChoice,directory?.photoMode]);
  const scannerLive=useRef(scannerKey);scannerLive.current=scannerKey;
  useEffect(()=>{
    current.current=true;
    const timer=window.setInterval(()=>{setNow(Date.now());setTick(performance.now());},250);
    void loadDirectory();
    return()=>{current.current=false;operation.current=null;sequence.current++;photoSeq.current++;window.clearInterval(timer);};
    // The parent keys this component by exact actor/session/lot/role revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);
  async function run(label:string,action:WalkInAction,settle:(r:WalkInResult)=>void){
    if(operation.current!==null||!current.current)return;
    const id=++sequence.current;operation.current=id;setBusy(label);setNotice("");
    let result:WalkInResult;
    try{result=await onRequest(scope,action);}catch{result={ok:false,status:0,message:"Chưa nhận được xác nhận. Không tạo yêu cầu khác."};}
    if(!current.current||operation.current!==id)return;
    operation.current=null;setBusy(null);settle(result);
  }
  function resetClaims(keepPhoto=false){
    photoSeq.current++;setCapture(null);setPhysical(false);setAnalysisRevision(n=>n+1);
    if(!keepPhoto)setPhoto(null);
  }
  function resetQr(){setVerified(null);setQrInput("");setPhysical(false);}
  function loadDirectory(){
    if(attempt)return;
    void run("directory",{kind:"directory"},r=>{
      if(r.ok&&"gates" in r.data){setDirectory(r.data);setGateId("");resetQr();resetClaims();}
      else{setDirectory(null);setNotice(!r.ok?r.message:"Chưa xác nhận được cổng vào.");}
    });
  }
  function changePlate(value:string){
    if(locked)return;
    setRawPlate(value);setSuggestion("");resetClaims(true);
  }
  function changeGate(value:string){if(locked)return;setGateId(value);resetQr();resetClaims();setSuggestion("");}
  function readQr(value:string){
    if(locked||!configured)return;
    if(verified?.raw===value.trim())return;
    setVerified(null);setPhysical(false);setQrInput(value.trim());
  }
  function verifyQr(){
    const raw=qrInput.trim();if(!configured||locked||!ordinaryQr(raw)){setNotice("Chỉ dùng đúng QR vào bãi của Go, không dùng mã đặt chỗ hoặc mã ra bãi.");return;}
    const start=performance.now();setVerified(null);
    void run("verify",{kind:"verify",token:raw},r=>{
      if(r.ok&&"expiresAt" in r.data&&"lotId" in r.data){
        const remaining=Math.min(60000-(performance.now()-start),Date.parse(r.data.expiresAt)-Date.now());
        if(remaining<=0){setNotice("Mã đã hết hạn. Quét mã mới.");setQrInput("");return;}
        const t=performance.now();setTick(t);setVerified({raw,meta:r.data,deadline:t+remaining});setQrInput("");
      }else setNotice(!r.ok?r.message:"Chưa xác minh được QR.");
    });
  }
  async function capturePhoto(dataUrl:string){
    if(locked||!photoRequired||!configured)return;
    const id=++photoSeq.current,key=scannerKey;setCapture(null);setPhoto(null);setPhysical(false);
    try{
      const blob=await prepareGatePhoto(dataUrl);
      if(current.current&&photoSeq.current===id&&scannerLive.current===key)setPhoto(blob);
    }catch{if(current.current&&photoSeq.current===id)setNotice("Chưa chuẩn bị được ảnh. Chụp lại.");}
  }
  function savePhoto(){
    if(locked||!photoRequired||!configured||!photo||!validPlate||!vehicleType)return;
    const c=capture&&capture.gateId===gateId&&capture.plate===plate&&capture.vehicleType===vehicleType&&capture.photo===photo
      ?capture:{requestId:crypto.randomUUID(),gateId,plate,vehicleType,photo,meta:null,proofValid:false};
    setCapture({...c,proofValid:false});setPhysical(false);
    void run("upload",{kind:"stage",gateId:c.gateId,requestId:c.requestId,plate:c.plate,vehicleType:c.vehicleType,photo:c.photo},r=>{
      if(r.ok&&"claimId" in r.data&&(!c.meta||c.meta.claimId===r.data.claimId))
        setCapture({...c,meta:r.data,proofValid:r.data.state==="READY_FOR_CONFIRMATION"});
      else setNotice(!r.ok?r.message:"Chưa xác nhận được ảnh đã lưu.");
    });
  }
  function checkPhoto(){
    const c=capture;if(!c||locked||operation.current!==null)return;
    // Rechecking invalidates the previous confirmation until the exact claim is freshly verified.
    // Retain the original bytes, request ID and known claim ID so retry never creates another intent.
    setCapture({...c,proofValid:false});setPhysical(false);
    void run("status",{kind:"status",gateId:c.gateId,requestId:c.requestId},r=>{
      if(r.ok&&"claimId" in r.data&&(!c.meta||c.meta.claimId===r.data.claimId))
        setCapture({...c,meta:r.data,proofValid:r.data.state==="READY_FOR_CONFIRMATION"});
      else setNotice(!r.ok?r.message:"Chưa xác nhận được trạng thái ảnh.");
    });
  }
  function sendConfirm(c:ConfirmAttempt){
    if(operation.current!==null)return;
    setAttempt(c);
    void run("confirm",{kind:"confirm",requestId:c.requestId,command:c.command},r=>{
      if(r.ok&&"sessionId" in r.data){
        setReceipt(r.data);setAttempt(null);resetQr();resetClaims();setNotice("");
      }else{
        // A rejected retry (including expired auth/QR) cannot prove an earlier ambiguous
        // request was never committed. Only its authoritative receipt resolves uncertainty.
        const rejected=!r.ok&&[401,403,404,422].includes(r.status);
        const unknownSeen=c.unknownSeen||!rejected;
        setAttempt({...c,unknownSeen,definitive:rejected&&!unknownSeen});
        setNotice(!r.ok?r.message:"Chưa xác nhận được lượt vào. Kiểm tra lại cùng yêu cầu.");
      }
    });
  }
  function confirm(){
    if(!canConfirm||!verified||!vehicleType||!qrReady)return;
    const base={entryQr:verified.raw,gateId,actualPlate:plate,actualVehicleType:vehicleType,physicalConfirmed:true as const};
    if(photoRequired&&captureReady&&capture?.meta){
      sendConfirm({requestId:capture.requestId,command:{...base,evidenceState:"VERIFIED_CAPTURE",evidenceClaimId:capture.meta.claimId},definitive:false,unknownSeen:false});
    }else if(noCamera){
      sendConfirm({requestId:crypto.randomUUID(),command:{...base,evidenceState:"MISSING_MANUAL",missingEvidenceReason:reason.trim()},definitive:false,unknownSeen:false});
    }
  }
  function resetAll(){setReceipt(null);setAttempt(null);setRawPlate("");setVehicleType("");setSuggestion("");setReason("");resetQr();resetClaims();setNotice("");}
  return <>
    <section className="rounded-xl border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-primary-navy">1. Chọn cổng vào thực tế</h2>
        <button type="button" className={buttonClass} disabled={locked} onClick={loadDirectory}>Kiểm tra lại cổng</button></div>
      {directory?<><label className="mt-2 block text-sm">Cổng đang xử lý
        <select aria-label="Cổng vào" className={inputClass} value={gateId} disabled={locked||!directory.entryConfigured} onChange={e=>changeGate(e.target.value)}>
          <option value="">Chọn cổng</option>{directory.gates.map(g=><option key={g.gateId} value={g.gateId}>{g.code} ({g.direction==="BOTH"?"Vào/ra":"Vào"})</option>)}
        </select></label>
        {!directory.entryConfigured&&<p role="alert" className="mt-2 text-warning-text">Bãi chưa có cấu hình QR/cổng/ảnh phù hợp. Không chọn cổng thay thế hoặc bỏ qua ảnh.</p>}
        <p className="mt-2 text-xs text-text-secondary">{photoRequired?"Bãi yêu cầu ảnh đã lưu trước khi xác nhận.":noCamera?"Bãi xác nhận không có camera; cần lý do xử lý thủ công.":"Chưa xác nhận điều kiện ảnh."} Cấu hình không phải quyền mở thanh chắn.</p></>:<p role="status" className="text-sm">Chưa có danh sách cổng đã xác minh.</p>}
    </section>
    {configured&&<div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      <section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 className="font-semibold text-primary-navy">2. QR người dùng và xe thực tế</h2>
        {!locked&&<div>
          {photoRequired&&!directory?.ocrConfigured&&<div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={cameraChoice==="QR"} className={buttonClass} onClick={()=>setCameraChoice("QR")}>Quét QR</button>
            <button type="button" aria-pressed={cameraChoice==="PHOTO"} className={buttonClass} onClick={()=>setCameraChoice("PHOTO")}>Chụp ảnh</button>
          </div>}
          <Scanner key={scannerKey} title="Camera vào bãi" openButtonLabel="Mở camera"
            enableQrScan={!photoRequired||directory?.ocrConfigured||cameraChoice==="QR"}
            enablePlateOcr={Boolean(directory?.ocrConfigured&&photoRequired)}
            rejectQrEvidence={photoRequired} compact requestPlateOcr={requestOcr}
            analysisContextKey={scannerKey}
            onQrDetected={code=>{if(scannerLive.current===scannerKey)readQr(code);}}
            onPlateDetected={code=>{if(scannerLive.current===scannerKey&&!locked)setSuggestion(normalizeEvidencePlate(code));}}
            onSnapshot={data=>{if(scannerLive.current===scannerKey&&photoRequired&&(directory?.ocrConfigured||cameraChoice==="PHOTO"))void capturePhoto(data);}}
            onSnapshotDiscard={()=>{if(scannerLive.current===scannerKey&&!locked&&!capture){photoSeq.current++;setPhoto(null);}}}/>
        </div>}
        <label className="text-sm">Mã QR vào bãi (quét hoặc nhập)
          <input type="password" autoComplete="off" aria-label="Mã QR vào bãi" value={qrInput} disabled={locked} maxLength={64} className={inputClass}
            onChange={e=>readQr(e.target.value)}/>
        </label>
        <button type="button" className={buttonClass} disabled={locked||!ordinaryQr(qrInput)} onClick={verifyQr}>Kiểm tra mã QR</button>
        <p role="status" className="text-sm">{qrReady?"Danh tính Go đã được xác minh tạm thời. Không xác nhận quyền sở hữu xe.":verified?"Mã đã hết hạn, cần mã mới.":"Chưa xác minh mã."}</p>
        {suggestion&&<div className="rounded-lg border p-2 text-sm">OCR gợi ý: {suggestion} <button type="button" className={buttonClass} disabled={locked} onClick={()=>changePlate(suggestion)}>Dùng gợi ý</button></div>}
        <label className="text-sm">Biển số thực tế (nhân viên xác nhận)
          <input aria-label="Biển số thực tế" autoComplete="off" value={rawPlate} maxLength={30} disabled={locked} className={inputClass} onChange={e=>changePlate(e.target.value)}/>
        </label>
        <label className="text-sm">Loại xe thực tế
          <select aria-label="Loại xe thực tế" className={inputClass} value={vehicleType} disabled={locked} onChange={e=>{setVehicleType(e.target.value as VehicleType|"");resetClaims(true);}}>
            <option value="">Chọn loại xe</option>{vehicleTypes.map(t=><option key={t} value={t}>{labels[t]}</option>)}
          </select>
        </label>
      </section>
      <section className="flex min-w-0 flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 className="font-semibold text-primary-navy">3. Ảnh và xác nhận thực tế</h2>
        {photoRequired?<div className="flex flex-col gap-2">
          {photo?<EvidenceBlobPreview key={capture?.requestId??"draft"} photo={photo} alt="Ảnh xe đang chờ xác minh"/>:<p className="text-sm">Chụp ảnh xe, kiểm tra biển số rồi lưu.</p>}
          <button type="button" className={primaryClass} disabled={locked||!photo||!validPlate||!vehicleType||captureReady} onClick={savePhoto}>Xác nhận ảnh cho {plate||"xe"} và lưu</button>
          {capture&&<button type="button" className={buttonClass} disabled={locked} onClick={checkPhoto}>Kiểm tra trạng thái lưu ảnh</button>}
          <p role="status" className="text-sm">{captureReady?"Máy chủ đã xác minh ảnh đúng yêu cầu.":capture?.meta?.state==="ATTACHED"?"Ảnh đã gắn với lượt trước. Không xác nhận mới.":capture?.meta?.state==="EXPIRED"?"Ảnh hết hạn. Chụp lại.":capture?"Đang chờ lưu/xác minh ảnh. Thử lại cùng ảnh, chưa xác nhận xe vào.":"Chưa lưu ảnh."}</p>
          {!locked&&photo&&<button type="button" className={buttonClass} onClick={()=>resetClaims()}>Bỏ ảnh tạm, chụp lại</button>}
        </div>:noCamera?<label className="text-sm">Lý do xử lý thủ công (bãi xác nhận không có camera)
          <textarea aria-label="Lý do xử lý thủ công" rows={3} maxLength={300} className={inputClass} value={reason} disabled={locked} onChange={e=>{setReason(e.target.value);setPhysical(false);}}/>
        </label>:null}
        <label className="flex min-h-11 items-center gap-2 rounded-md border p-2 text-sm">
          <input type="checkbox" checked={physical} disabled={locked} onChange={e=>setPhysical(e.target.checked)}/> Tôi đã kiểm tra xe thực tế và xác nhận xe vào.
        </label>
        <button type="button" className={primaryClass} disabled={!canConfirm} onClick={confirm}>Xác nhận xe vào bãi</button>
        {busy&&<p role="status" className="text-sm">Đang xử lý, không tạo yêu cầu khác.</p>}
        {notice&&<p role="alert" className="text-sm text-warning-text">{notice}</p>}
        {attempt&&<div className="flex flex-col gap-2 rounded-lg border border-warning p-3">
          <p className="text-sm">Yêu cầu đang giữ nguyên để tránh ghi nhận trùng. Không dùng lối vào cũ thay thế.</p>
          <button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>sendConfirm(attempt)}>Kiểm tra lại cùng yêu cầu</button>
          <button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>void reloadSessions()}>Tải lại danh sách phiên</button>
          {attempt.definitive&&<button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>{setAttempt(null);resetQr();setPhysical(false);}}>Yêu cầu bị từ chối, kiểm tra và quét lại</button>}
        </div>}
        {receipt&&<div role="status" className="rounded-lg border border-success p-3 text-sm">
          <p className="font-semibold">Máy chủ đã xác nhận lượt vào • {receipt.plate}</p>
          <p>Mã phiên: {receipt.sessionId.slice(0,8).toUpperCase()}</p><p>Phí đang chờ tính. Chưa thu tiền, chưa xác nhận xe ra, không mở thanh chắn.</p>
          <button type="button" className={buttonClass} onClick={resetAll}>Tiếp nhận xe tiếp theo</button>
        </div>}
      </section>
    </div>}
    {!configured&&notice&&<p role="alert" className="rounded-lg border p-3 text-warning-text">{notice}</p>}
    <p className="text-xs text-text-secondary">Mã và ảnh chỉ ở bộ nhớ tạm; đổi bãi/phiên hoặc rời trang sẽ xóa. Nếu mất kết nối khi xác nhận, kiểm tra danh sách phiên trước khi ghi lượt mới.</p>
  </>;
}
