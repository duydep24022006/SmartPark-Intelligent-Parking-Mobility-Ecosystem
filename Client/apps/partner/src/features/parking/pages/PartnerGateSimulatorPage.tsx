"use client";

// SRS Traceability: G01 (Live Gate Control Station — Real PG Entry/Exit, 2-Factor Plate+QR, ISO Ticket QR, Visual Barrier & G02 Sync)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  MapPin,
  QrCode,
  Radio,
  ShieldAlert,
  Ticket,
  Wifi,
  WifiOff,
} from "lucide-react";
import {
  AlertBanner,
  CapacityBar,
  StatusBadge,
  computeAvailableCapacity,
  formatShortVnTime,
  formatVnd,
} from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";
import { isPartnerSessionClosed } from "../types/session-state";
import { useGateEvidence } from "../hooks/useGateEvidence";
import { GateEvidenceDraftPanel, GateEvidenceUploadStatus } from "../components/GateEvidenceDraftPanel";
import { SessionEvidenceDialog } from "../components/SessionEvidenceDialog";
import { publishGateLiveEvent } from "@/features/parking/api/gate-live-channel";

const LiveCameraScanner = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.LiveCameraScanner),
  { ssr: false }
);

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

interface GateLogItem {
  id: string;
  time: string;
  lane: string;
  status: "SUCCESS" | "PENDING" | "WARNING" | "ERROR";
  message: string;
}

interface IssuedTicketCard {
  sessionId: string;
  plate: string;
  vehicleType: string;
  ticketQrCode: string;
  entryTime: string;
  lotName: string;
}

export default function GateSimulatorPage() {
  const {
    lots,
    selectedLotId,
    setSelectedLotId,
    currentLot,
    sessions, sessionsConfirmed, canActOnSession, loadState, reloadSessions,
    offlineMode,
    setOfflineMode,
    offlineQueueCount,
    recordVehicleEntryLive,
    markSessionPaidLive,
    confirmVehicleExitedLive,
    currentUser, role, backendConnected,
  } = usePartner();

  const [direction, setDirection] = useState<"ENTRY" | "EXIT">("ENTRY");
  const [gateCode, setGateCode] = useState("Cổng vào 01 — Làn xe máy");
  const [entryPlate, setEntryPlate] = useState("29B1-678.90");
  const [vehicleType, setVehicleType] = useState("Xe máy");
  const [issuedTicket, setIssuedTicket] = useState<IssuedTicketCard | null>(null);

  const [selectedExitSessionId, setSelectedExitSessionId] = useState<string>("");
  const [exitPlate, setExitPlate] = useState("");
  const [exitQrToken, setExitQrToken] = useState("");
  const [manualOverride, setManualOverride] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");

  const [autoBarrierEnabled, setAutoBarrierEnabled] = useState(true);
  const [barrierState, setBarrierState] = useState<"CLOSED" | "OPEN" | "LOCKED_ALERT">("CLOSED");
  const [busy, setBusy] = useState(false);
  const busyRef=useRef(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error" | "warning" | "info"; text: string } | null>(null);
  const [logs, setLogs] = useState<GateLogItem[]>([
    {
      id: "LOG-0",
      time: "Khởi tạo",
      lane: "Trạm Cổng Trực Tiếp",
      status: "SUCCESS",
      message:
        "Đã kết nối hệ thống & đồng bộ trực tiếp sang Màn hình Cổng Khách hàng (G02). Mọi thao tác vào/ra đều được ghi nhận trực tuyến.",
    },
  ]);

  const activeSessions = sessionsConfirmed ? sessions.filter((s) => !isPartnerSessionClosed(s.state) && canActOnSession(s.id)) : [];
  const selectedExitSession =
    activeSessions.find((s) => s.id === selectedExitSessionId) ?? activeSessions[0] ?? null;
  const evidence=useGateEvidence(direction,direction==="EXIT"?selectedExitSession?.id??"":"",direction==="ENTRY"?entryPlate:exitPlate);
  const ownerKey=`${currentUser?.userId??""}|${selectedLotId}|${role}|${evidence.authorized?"online":"blocked"}`;
  const [scannerRevision,setScannerRevision]=useState(0);
  const scannerScopeKey=`${ownerKey}|${direction}|${direction==="EXIT"?selectedExitSession?.id??"":""}|${scannerRevision}`;
  const scannerScopeRef=useRef(scannerScopeKey);scannerScopeRef.current=scannerScopeKey;
  const canUseScanner=()=>!busyRef.current&&scannerScopeRef.current===scannerScopeKey&&(direction==="ENTRY" || (selectedExitSession !== null && canActOnSession(selectedExitSession.id)));
  function clearScannerPreview(){scannerScopeRef.current="";setScannerRevision(prev=>prev+1);}
  const [viewer,setViewer]=useState<{key:string;id:string;plate:string}|null>(null);
  useEffect(()=>{setViewer(null);},[ownerKey,backendConnected]);
  function openEvidence(session:{id:string;plate:string}){if(!evidence.authorized){setFeedback({tone:"warning",text:"Chưa có quyền hoặc kết nối để xem ảnh."});return;}setViewer({key:ownerKey,...session});}
  function beginOperation(){if(busyRef.current)return false;busyRef.current=true;setBusy(true);return true;}
  function finishOperation(){busyRef.current=false;setBusy(false);}


  useEffect(() => {
    if (direction === "EXIT" && selectedExitSession) {
      setExitPlate(selectedExitSession.plate);
      if (!selectedExitSession.requiresSmartPassQr && selectedExitSession.ticketQrCode && !exitQrToken) {
        setExitQrToken(selectedExitSession.ticketQrCode);
      }
      if (selectedExitSession.theftLocked) {
        setBarrierState("LOCKED_ALERT");
      }
    }
  }, [direction, selectedExitSession?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (direction !== "EXIT" || sessionsConfirmed || loadState.sessions === "loading" || loadState.lots === "loading") return;
    setExitPlate("");
    setExitQrToken("");
    setManualOverride(false);
    setOverrideReason("");
    setSelectedExitSessionId("");
  }, [direction, sessionsConfirmed, loadState.sessions, loadState.lots]);

  const available = computeAvailableCapacity(currentLot);

  function appendLog(status: GateLogItem["status"], message: string) {
    const now = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    setLogs((prev) => [
      { id: `LOG-${Date.now()}-${prev.length}`, time: now, lane: gateCode, status, message },
      ...prev.slice(0, 14),
    ]);
  }

  function broadcastToKiosk(params: {
    status: "IDLE" | "ENTRY_WELCOME" | "AWAITING_PAYMENT" | "PAID_OPEN_BARRIER" | "EXITED_GOODBYE" | "ALERT_BLOCKED";
    plate: string;
    entryTime: string;
    fee: number;
    sessionCode: string;
    headline: string;
    instruction: string;
    qrPayload?: string;
    qrCaption?: string;
    barrierOpen: boolean;
  }) {
    publishGateLiveEvent({
      updatedAt: new Date().toISOString(),
      lotId: currentLot.id,
      lotName: currentLot.name,
      lane: gateCode,
      ...params,
    });
  }

  async function handleConfirmEntryLive() {
    if (!entryPlate.trim()) {
      setFeedback({ tone: "error", text: "Vui lòng nhập biển số xe cần cho vào bãi." });
      return;
    }
    if(!beginOperation())return;
    const captured=evidence.snapshotForCommit();
    setFeedback(null);
    let res: Awaited<ReturnType<typeof recordVehicleEntryLive>>;
    try{res=await recordVehicleEntryLive(entryPlate,vehicleType);}catch{setFeedback({tone:"error",text:"Chưa xác nhận được phiên xe vào. Kiểm tra phiên trước khi thử lại."});return;}finally{finishOperation();}

    if (!res.ok) {
      setBarrierState("LOCKED_ALERT");
      setFeedback({ tone: "error", text: res.message });
      appendLog("ERROR", res.message);
      broadcastToKiosk({
        status: "ALERT_BLOCKED",
        plate: entryPlate.trim().toUpperCase(),
        entryTime: "—",
        fee: 0,
        sessionCode: "TỪ CHỐI",
        headline: "Không thể cho xe vào bãi",
        instruction: res.message,
        barrierOpen: false,
      });
      return;
    }

    const created = res.session;
    evidence.afterCommit(captured,created);
    clearScannerPreview();
    const ticketQr = created?.ticketQrCode ?? "";
    const normalizedPlate = created?.plate ?? entryPlate.trim().toUpperCase();
    const entryTimeText = created?.entryAt ? formatShortVnTime(created.entryAt) : "Vừa vào";

    if (created && ticketQr) {
      setIssuedTicket({
        sessionId: created.id,
        plate: normalizedPlate,
        vehicleType,
        ticketQrCode: ticketQr,
        entryTime: entryTimeText,
        lotName: currentLot.name,
      });
    }

    if (autoBarrierEnabled) {
      setBarrierState("OPEN");
      window.setTimeout(() => setBarrierState("CLOSED"), 4000);
    }
    setFeedback({ tone: "success", text: res.message });
    appendLog(
      "SUCCESS",
      `XE VÀO BÃI THẬT: ${normalizedPlate} (${vehicleType})${ticketQr ? ` • Cấp mã QR vé lượt ${ticketQr}` : ""}.`
    );
    broadcastToKiosk({
      status: "ENTRY_WELCOME",
      plate: normalizedPlate,
      entryTime: entryTimeText,
      fee: 0,
      sessionCode: created ? created.id.slice(0, 8).toUpperCase() : "MỚI",
      headline: "Chào mừng quý khách — Mời xe vào bãi",
      instruction: ticketQr
        ? "Quý khách vui lòng chụp/lưu mã QR vé lượt bên cạnh để xuất trình khi ra cổng."
        : "Phiên gửi xe đã được ghi nhận trên hệ thống SmartPark.",
      qrPayload: ticketQr || undefined,
      qrCaption: ticketQr ? `MÃ QR VÉ LƯỢT • ${ticketQr}` : undefined,
      barrierOpen: autoBarrierEnabled,
    });
  }

  function handleCameraQrScanned(code: string) {
    if(!canUseScanner())return;
    const trimmed = code.trim();
    if (!trimmed) return;
    setExitQrToken(trimmed);

    // Tự động nhận diện nếu mã QR khớp với một vé lượt đang gửi tại bãi
    const matched = activeSessions.find(
      (s) => s.ticketQrCode && s.ticketQrCode.toUpperCase() === trimmed.toUpperCase()
    );
    if (matched) {
      setDirection("EXIT");
      setGateCode("Cổng ra 01 — Làn hỗn hợp");
      setSelectedExitSessionId(matched.id);
      setExitPlate(matched.plate);
      setFeedback({
        tone: "success",
        text: `Camera đã quét đúng mã vé lượt ${trimmed} → Tự chọn xe ${matched.plate}!`,
      });
      appendLog("SUCCESS", `Camera nhận diện mã vé lượt ${trimmed} khớp xe ${matched.plate}.`);
      broadcastToKiosk({
        status: matched.theftLocked ? "ALERT_BLOCKED" : "AWAITING_PAYMENT",
        plate: matched.plate,
        entryTime: matched.entryTime,
        fee: matched.fee,
        sessionCode: matched.id.slice(0, 8).toUpperCase(),
        headline: matched.theftLocked
          ? "CẢNH BÁO: XE ĐANG BẬT KHÓA CHỐNG TRỘM"
          : "Đã nhận diện xe tại làn ra — Chờ xác nhận thanh toán",
        instruction: matched.theftLocked
          ? "Hệ thống khóa cứng barrier. Vui lòng chờ nhân viên an ninh xác minh chủ xe."
          : `Vui lòng thanh toán phí gửi xe ${formatVnd(matched.fee)} để mở barrier.`,
        qrPayload: `SMARTPARK-PAY|${matched.id.slice(0, 8).toUpperCase()}|${matched.fee}`,
        qrCaption: `VIETQR THANH TOÁN • ${formatVnd(matched.fee)}`,
        barrierOpen: false,
      });
    } else {
      setFeedback({
        tone: "info",
        text: `Camera đã quét mã QR SmartPass: ${trimmed} — hãy kiểm tra đúng phiên xe & biển số rồi bấm Bước 1/Bước 2.`,
      });
      appendLog("PENDING", `Camera quét được mã SmartPass QR: ${trimmed}.`);
    }
  }

  async function handleExitStep1PayLive() {
    if (!selectedExitSession || !canActOnSession(selectedExitSession.id)) {
      setFeedback({ tone: "warning", text: "Không có phiên xe đang gửi nào để xử lý ra cổng." });
      return;
    }
    if(!beginOperation())return;
    setFeedback(null);
    let res: Awaited<ReturnType<typeof markSessionPaidLive>>;
    try{res=await markSessionPaidLive(selectedExitSession.id, {
      exitPlate,
      qrToken: manualOverride ? undefined : exitQrToken,
      manualOverrideReason: manualOverride ? overrideReason : undefined,
    });}catch{setFeedback({tone:"error",text:"Chưa xác nhận được kết quả thanh toán. Kiểm tra phiên trước khi thử lại."});return;}finally{finishOperation();}

    if (!res.ok) {
      setBarrierState("LOCKED_ALERT");
      setFeedback({ tone: "error", text: res.message });
      appendLog("ERROR", `TỪ CHỐI CỔNG RA: ${res.message}`);
      broadcastToKiosk({
        status: "ALERT_BLOCKED",
        plate: exitPlate.trim().toUpperCase() || selectedExitSession.plate,
        entryTime: selectedExitSession.entryTime,
        fee: selectedExitSession.fee,
        sessionCode: selectedExitSession.id.slice(0, 8).toUpperCase(),
        headline: "Cổng ra bị chặn — Cần kiểm tra lại",
        instruction: res.message,
        barrierOpen: false,
      });
      return;
    }

    if (autoBarrierEnabled) setBarrierState("OPEN");
    setFeedback({ tone: "success", text: res.message });
    appendLog("PENDING", res.message);
    broadcastToKiosk({
      status: "PAID_OPEN_BARRIER",
      plate: selectedExitSession.plate,
      entryTime: selectedExitSession.entryTime,
      fee: selectedExitSession.fee,
      sessionCode: selectedExitSession.id.slice(0, 8).toUpperCase(),
      headline: "Xác thực Biển số + QR & Thanh toán thành công",
      instruction: "Thanh chắn đang mở — Mời quý khách di chuyển xe qua làn ra.",
      barrierOpen: autoBarrierEnabled,
    });
  }

  async function handleExitStep2ConfirmLive() {
    if (!selectedExitSession || !canActOnSession(selectedExitSession.id)) {
      setFeedback({ tone: "warning", text: "Không có phiên xe nào được chọn để xác nhận ra bãi." });
      return;
    }
    if(!beginOperation())return;
    const captured=evidence.snapshotForCommit();
    setFeedback(null);
    let res: Awaited<ReturnType<typeof confirmVehicleExitedLive>>;
    try{res=await confirmVehicleExitedLive(selectedExitSession.id, {
      exitPlate,
      qrToken: manualOverride ? undefined : exitQrToken,
      manualOverrideReason: manualOverride ? overrideReason : undefined,
    });}catch{setFeedback({tone:"error",text:"Chưa xác nhận được xe ra. Kiểm tra phiên trước khi thử lại."});return;}finally{finishOperation();}

    if (!res.ok) {
      setBarrierState("LOCKED_ALERT");
      setFeedback({ tone: "error", text: res.message });
      appendLog("ERROR", `CHẶN MỞ CỔNG: ${res.message}`);
      broadcastToKiosk({
        status: "ALERT_BLOCKED",
        plate: exitPlate.trim().toUpperCase() || selectedExitSession.plate,
        entryTime: selectedExitSession.entryTime,
        fee: selectedExitSession.fee,
        sessionCode: selectedExitSession.id.slice(0, 8).toUpperCase(),
        headline: "Không thể xác nhận xe ra khỏi bãi",
        instruction: res.message,
        barrierOpen: false,
      });
      return;
    }

    evidence.afterCommit(captured,res.session);
    clearScannerPreview();
    setBarrierState("CLOSED");
    setExitQrToken("");
    setManualOverride(false);
    setOverrideReason("");
    setFeedback({ tone: "success", text: res.message });
    appendLog("SUCCESS", res.message);
    broadcastToKiosk({
      status: "EXITED_GOODBYE",
      plate: selectedExitSession.plate,
      entryTime: selectedExitSession.entryTime,
      fee: 0,
      sessionCode: selectedExitSession.id.slice(0, 8).toUpperCase(),
      headline: "Xe đã ra khỏi bãi — Chúc thượng lộ bình an!",
      instruction: "Sức chứa bãi xe đã được giải phóng. Làn cổng sẵn sàng đón phương tiện tiếp theo.",
      barrierOpen: false,
    });
  }

  return (
    <div className="flex min-h-screen flex-col bg-surface-bg text-text-main">
      <header className="flex flex-wrap items-center justify-between gap-4 bg-primary-navy px-6 py-4 text-on-primary-navy">
        <div className="flex items-center gap-3">
          <Link
            href="/operations"
            aria-label="Quay lại Vận hành"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-primary-navy-hover"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </Link>
          <div>
            <h1 className="font-title text-xl font-bold">Trạm Điều Khiển Cổng Trực Tiếp</h1>
            <p className="text-sm text-white/80">
              {currentLot.name} • Chế độ {currentLot.mode} • Kết nối trực tuyến, Camera QR &amp; Đồng bộ Màn hình Cổng G02
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lots.length > 1 ? (
            <label className="flex items-center gap-2 text-xs">
              <span className="sr-only">Chọn bãi xe trực cổng</span>
              <select
                value={selectedLotId}
                disabled={busy}
                onChange={(e) => {clearScannerPreview();setSelectedLotId(e.target.value);}}
                aria-label="Chọn bãi xe trực cổng"
                className="min-h-[44px] rounded-lg border border-white/25 bg-primary-navy-hover px-3 text-xs font-semibold text-white"
              >
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-white/25 bg-primary-navy-hover px-3 text-xs font-semibold text-white">
              <MapPin className="h-4 w-4 text-brand-yellow" aria-hidden="true" />
              <span>{currentLot.name}</span>
            </div>
          )}

          <a
            href="/gate/display"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-brand-yellow px-4 font-label text-label-md text-on-brand-yellow"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            <span>Mở Màn hình Cổng (Tab mới)</span>
          </a>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl grid-cols-1 gap-6 p-6 lg:grid-cols-12">
        {/* CỘT TRÁI: CAMERA + ĐIỀU KHIỂN LÀN VÀO / LÀN RA THẬT */}
        <section className="flex flex-col gap-5 rounded-2xl border border-border-default bg-surface p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-title text-section-title text-primary-navy">
              Điều khiển làn cổng trực tiếp
            </h2>
            <div className="inline-flex rounded-lg border border-border-default bg-surface-bg p-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if(busyRef.current)return;
                  clearScannerPreview();
                  setDirection("ENTRY");
                  setGateCode("Cổng vào 01 — Làn xe máy");
                  setFeedback(null);
                }}
                className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold ${
                  direction === "ENTRY" ? "bg-primary-navy text-white" : "text-text-secondary"
                }`}
              >
                Làn Vào (Cấp vé QR)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if(busyRef.current)return;
                  clearScannerPreview();
                  setDirection("EXIT");
                  setGateCode("Cổng ra 01 — Làn hỗn hợp");
                  setFeedback(null);
                }}
                className={`min-h-[38px] rounded-md px-3.5 text-xs font-semibold ${
                  direction === "EXIT" ? "bg-primary-navy text-white" : "text-text-secondary"
                }`}
              >
                Làn Ra (2 Yếu tố)
              </button>
            </div>
          </div>

          {feedback ? <AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner> : null}

          <LiveCameraScanner
            key={scannerScopeKey}
            title="Camera làn cổng (Quét QR + Đọc biển số OCR + Chụp ảnh)"
            openButtonLabel="Mở Camera quét QR / Đọc biển số"
            enableQrScan
            enablePlateOcr
            compact
            onQrDetected={handleCameraQrScanned}
            onPlateDetected={(detectedPlate, confidence) => {
              if(!canUseScanner())return;
              const cleanNorm = detectedPlate.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
              if (direction === "ENTRY") {
                setEntryPlate(detectedPlate);
                setFeedback({
                  tone: "success",
                  text: `OCR đã đọc được biển số vào ${detectedPlate} (độ tin cậy ${confidence}%) — đã tự điền vào ô Biển số xe vào!`,
                });
                appendLog("SUCCESS", `OCR nhận diện biển số vào ${detectedPlate} (${confidence}%).`);
              } else {
                setExitPlate(detectedPlate);
                const matched = activeSessions.find(
                  (s) => s.plate.replace(/[^A-Za-z0-9]/g, "").toUpperCase() === cleanNorm
                );
                if (matched) {
                  setSelectedExitSessionId(matched.id);
                  if (!matched.requiresSmartPassQr && matched.ticketQrCode && !exitQrToken) {
                    setExitQrToken(matched.ticketQrCode);
                  }
                  setBarrierState(matched.theftLocked ? "LOCKED_ALERT" : "CLOSED");
                  setFeedback({
                    tone: matched.theftLocked ? "error" : "success",
                    text: matched.theftLocked
                      ? `OCR đọc thấy xe ${detectedPlate} — CẢNH BÁO XE ĐANG BẬT KHÓA CHỐNG TRỘM!`
                      : `OCR đọc được biển số ra ${detectedPlate} (${confidence}%) và tự khớp đúng phiên đang gửi!`,
                  });
                } else {
                  setFeedback({
                    tone: "info",
                    text: `OCR đã đọc được biển số ra ${detectedPlate} (${confidence}%) — đã điền vào ô đối chiếu.`,
                  });
                }
                appendLog("SUCCESS", `OCR nhận diện biển số ra ${detectedPlate} (${confidence}%).`);
              }
            }}
            onSnapshot={(dataUrl) => {
              if(!canUseScanner())return;
              void evidence.capture(dataUrl);
            }}
          />
          <GateEvidenceDraftPanel flow={evidence} busy={busy}/>
          <GateEvidenceUploadStatus flow={evidence} onView={openEvidence}/>
          {evidence.authorized&&viewer?.key===ownerKey&&<SessionEvidenceDialog key={`${ownerKey}|${viewer.id}`} session={viewer} scope={{lotId:selectedLotId,operatorId:currentUser?.userId??""}} onClose={()=>setViewer(null)}/>}


          {direction === "ENTRY" ? (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Biển số xe vào *</span>
                  <input
                    type="text"
                    value={entryPlate}
                    disabled={busy}
                    onChange={(e) => setEntryPlate(e.target.value)}
                    placeholder="VD: 29B1-678.90"
                    className="min-h-[44px] rounded-lg border border-border-strong px-3 font-mono uppercase"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Loại phương tiện</span>
                  <select
                    value={vehicleType}
                    disabled={busy}
                    onChange={(e) => setVehicleType(e.target.value)}
                    className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3"
                  >
                    <option value="Xe máy">Xe máy</option>
                    <option value="Ô tô con">Ô tô con</option>
                    <option value="Xe đạp điện">Xe đạp điện</option>
                  </select>
                </label>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmEntryLive()}
                className="min-h-[50px] rounded-xl bg-action-blue px-4 text-sm font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
              >
                {busy ? "Đang ghi nhận..." : "Ghi nhận Xe Vào Bãi & Cấp Mã QR Vé Lượt"}
              </button>

              {issuedTicket ? (
                <div className="flex flex-col items-center gap-4 rounded-2xl border-2 border-primary-navy/20 bg-surface-bg p-4 sm:flex-row">
                  <div className="h-36 w-36 shrink-0 rounded-xl border border-border-strong bg-white p-1.5">
                    <RealQrCode
                      value={issuedTicket.ticketQrCode}
                      size={132}
                      alt={`QR vé lượt ${issuedTicket.ticketQrCode}`}
                    />
                  </div>
                  <div className="flex flex-1 flex-col gap-1 text-xs">
                    <div className="inline-flex items-center gap-1.5 font-title text-sm font-bold text-primary-navy">
                      <Ticket className="h-4 w-4 text-action-blue" aria-hidden="true" />
                      <span>VÉ LƯỢT ĐIỆN TỬ VỪA PHÁT HÀNH</span>
                    </div>
                    <div>
                      Biển số: <strong className="font-mono text-sm">{issuedTicket.plate}</strong> ({issuedTicket.vehicleType})
                    </div>
                    <div>
                      Bãi xe: <strong>{issuedTicket.lotName}</strong> • Giờ vào: <strong>{issuedTicket.entryTime}</strong>
                    </div>
                    <div className="mt-1 rounded bg-white px-2.5 py-1.5 font-mono text-sm font-bold text-action-blue ring-1 ring-border-default">
                      {issuedTicket.ticketQrCode}
                    </div>
                    <p className="text-[11px] text-text-secondary">
                      Bạn có thể dùng điện thoại chụp mã QR thật này, sau đó chuyển sang <strong>Làn Ra</strong> và giơ trước webcam để test quét ra cổng thật!
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Phiên xe đang trong bãi cần cho ra</span>
                <select
                  value={selectedExitSession?.id ?? ""}
                  disabled={busy || !sessionsConfirmed}
                  onChange={(e) => {
                    const found = activeSessions.find((x) => x.id === e.target.value);
                    clearScannerPreview();
                    setSelectedExitSessionId(e.target.value);
                    if (found) {
                      setExitPlate(found.plate);
                      setExitQrToken(found.requiresSmartPassQr ? "" : found.ticketQrCode);
                      setBarrierState(found.theftLocked ? "LOCKED_ALERT" : "CLOSED");
                    }
                  }}
                  className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 font-mono text-sm"
                >
                  {activeSessions.length === 0 ? (
                    <option value="">{!sessionsConfirmed ? "Chưa xác nhận danh sách xe" : sessions.length >= 80 ? "Không có xe phù hợp trong các phiên đã tải" : "Không có xe nào đang trong bãi"}</option>
                  ) : (
                    activeSessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.plate} • {s.customer} • {formatVnd(s.fee)} ({s.state === "PAID_PENDING_EXIT" ? "Đã thu phí" : "Đang gửi"})
                      </option>
                    ))
                  )}
                </select>
              </label>

              {!sessionsConfirmed ? <AlertBanner tone="warning">
                {loadState.sessions === "forbidden" ? "Bạn không có quyền xem danh sách xe." : "Chưa xác nhận dữ liệu phiên xe. Không thể xử lý ra cổng."}
                {loadState.sessions !== "loading" && !offlineMode ? <button type="button" onClick={() => void reloadSessions()} className="ml-2 min-h-11 font-semibold underline">Tải lại danh sách xe</button> : null}
              </AlertBanner> : sessions.length >= 80 ? <p className="text-xs text-warning-text">Chỉ hiển thị các phiên đã tải (tối đa 80 phiên gần đây).</p> : null}
              {selectedExitSession?.theftLocked ? (
                <AlertBanner tone="error" title="CẢNH BÁO AN NINH: XE ĐANG BẬT KHÓA CHỐNG TRỘM">
                  Phương tiện <strong>{selectedExitSession.plate}</strong> đang bật chế độ Khóa chống trộm từ ứng dụng SmartPark Go. Hệ thống đã <strong>khóa cứng thanh chắn Barrier</strong>!
                </AlertBanner>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">1. Biển số đối chiếu tại cổng ra *</span>
                  <input
                    type="text"
                    value={sessionsConfirmed ? exitPlate : ""}
                    disabled={busy || !sessionsConfirmed}
                    onChange={(e) => setExitPlate(e.target.value)}
                    placeholder="Nhập biển số xe ra"
                    className="min-h-[42px] rounded-lg border border-border-strong px-3 font-mono text-sm uppercase"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <QrCode className="h-3.5 w-3.5 text-action-blue" aria-hidden="true" />
                    <span>2. Mã QR SmartPass / Vé lượt *</span>
                  </span>
                  <input
                    type="text"
                    disabled={busy || !sessionsConfirmed || manualOverride || Boolean(selectedExitSession?.exitQrVerified)}
                    value={!sessionsConfirmed ? "" : selectedExitSession?.exitQrVerified ? "ĐÃ XÁC THỰC QR ✓" : exitQrToken}
                    onChange={(e) => setExitQrToken(e.target.value)}
                    placeholder={
                      selectedExitSession?.requiresSmartPassQr
                        ? "Quét/dán SP-QR-... từ App Go"
                        : selectedExitSession?.ticketQrCode || "Quét/nhập mã vé lượt"
                    }
                    className="min-h-[42px] rounded-lg border border-border-strong px-3 font-mono text-sm disabled:bg-surface-bg"
                  />
                </label>
              </div>

              <div>
                <label className="inline-flex items-center gap-2 text-xs text-text-secondary">
                  <input
                    type="checkbox"
                    checked={manualOverride}
                    disabled={busy}
                    onChange={(e) => setManualOverride(e.target.checked)}
                    className="h-4 w-4 rounded border-border-strong"
                  />
                  <span>Ngoại lệ khẩn cấp (mất điện thoại / mất vé giấy — bắt buộc ghi lý do kiểm toán)</span>
                </label>
                {manualOverride ? (
                  <input
                    type="text"
                    value={overrideReason}
                    disabled={busy}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Nhập lý do ngoại lệ >= 10 ký tự (VD: Đã kiểm tra CCCD và đăng ký xe gốc)"
                    className="mt-2 min-h-[40px] w-full rounded-lg border border-warning bg-warning-bg/25 px-3 text-xs"
                  />
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={busy || !sessionsConfirmed || !selectedExitSession || !canActOnSession(selectedExitSession.id) || selectedExitSession.state === "PAID_PENDING_EXIT"}
                  onClick={() => void handleExitStep1PayLive()}
                  className="min-h-[48px] rounded-xl bg-brand-yellow px-4 text-sm font-semibold text-on-brand-yellow disabled:opacity-50"
                >
                  Bước 1: Xác thực 2 yếu tố &amp; Thu phí
                </button>
                <button
                  type="button"
                  disabled={busy || !sessionsConfirmed || !selectedExitSession || !canActOnSession(selectedExitSession.id)}
                  onClick={() => void handleExitStep2ConfirmLive()}
                  className="min-h-[48px] rounded-xl bg-action-blue px-4 text-sm font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
                >
                  Bước 2: Xác nhận xe đã qua cổng
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-default pt-3">
            <span className="text-xs text-text-secondary">
              Mở tab <strong>Màn hình Cổng</strong> đặt cạnh tab này để xem trạng thái khách hàng cập nhật tức thì.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const next = !offlineMode;
                setOfflineMode(next);
                appendLog(
                  next ? "WARNING" : "SUCCESS",
                  next
                    ? "Đã chuyển chế độ Ngoại tuyến: ghi tạm hàng đợi chờ đồng bộ."
                    : "Đã kết nối lại trực tuyến với hệ thống."
                );
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-border-strong px-3 text-xs font-semibold"
            >
              {offlineMode ? (
                <Wifi className="h-3.5 w-3.5 text-success" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-warning" aria-hidden="true" />
              )}
              <span>{offlineMode ? "Kết nối lại mạng" : "Chế độ ngoại tuyến"}</span>
            </button>
          </div>
        </section>

        {/* CỘT PHẢI: MÔ HÌNH THANH CHẮN BARRIER TRỰC QUAN + SỨC CHỨA + NHẬT KÝ */}
        <section className="flex flex-col gap-5 rounded-2xl border border-border-default bg-surface p-6 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-title text-section-title text-primary-navy">
              Trạng thái Cổng &amp; Sức chứa
            </h2>
            <div className="flex items-center gap-2">
              {offlineQueueCount > 0 ? (
                <StatusBadge tone="warning">Chờ đồng bộ: {offlineQueueCount}</StatusBadge>
              ) : null}
              <StatusBadge tone={offlineMode ? "warning" : "success"}>
                {offlineMode ? "Ngoại tuyến" : "Trực tuyến"}
              </StatusBadge>
            </div>
          </div>

          {/* Visual Animated Barrier Gate */}
          <div
            className={`relative overflow-hidden rounded-2xl border-2 p-4 transition-colors ${
              barrierState === "LOCKED_ALERT"
                ? "border-error bg-error-bg/40"
                : barrierState === "OPEN"
                  ? "border-success bg-success-bg/35"
                  : "border-border-strong bg-surface-bg"
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-primary-navy" aria-hidden="true" />
                <span className="text-xs font-bold uppercase text-primary-navy">
                  Thanh chắn Barrier trực quan
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoBarrierEnabled}
                onClick={() => setAutoBarrierEnabled(!autoBarrierEnabled)}
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  autoBarrierEnabled ? "bg-primary-navy text-white" : "bg-surface-subtle text-text-secondary"
                }`}
              >
                {autoBarrierEnabled ? "Có Barrier" : "Không Barrier"}
              </button>
            </div>

            <div className="relative flex h-28 items-end rounded-xl bg-primary-navy/95 px-5 pb-3 pt-4">
              {/* Đèn tín hiệu */}
              <div className="absolute right-4 top-3 flex items-center gap-2">
                <span
                  className={`h-3.5 w-3.5 rounded-full ${
                    barrierState === "OPEN"
                      ? "bg-emerald-400 shadow-[0_0_10px_#34d399]"
                      : "bg-red-500 shadow-[0_0_10px_#ef4444]"
                  }`}
                />
                <span className="font-mono text-[11px] font-bold text-white">
                  {barrierState === "OPEN"
                    ? "MỞ CỔNG"
                    : barrierState === "LOCKED_ALERT"
                      ? "KHÓA CẢNH BÁO"
                      : "ĐANG ĐÓNG"}
                </span>
              </div>

              {/* Trụ Barrier */}
              <div className="relative z-10 flex h-14 w-9 flex-col items-center justify-center rounded-t-md bg-brand-yellow text-primary-navy shadow">
                <span className="font-mono text-[10px] font-extrabold">SP</span>
              </div>

              {/* Cần gạt Barrier có chuyển động xoay mượt */}
              <div
                style={{
                  transform: barrierState === "OPEN" ? "rotate(-62deg)" : "rotate(0deg)",
                  transformOrigin: "left center",
                  transition: "transform 450ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
                className={`mb-9 -ml-1 h-2.5 flex-1 rounded-r-full ${
                  barrierState === "OPEN"
                    ? "bg-emerald-400"
                    : barrierState === "LOCKED_ALERT"
                      ? "bg-red-500"
                      : "bg-gradient-to-r from-red-500 via-white to-red-500"
                }`}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-xs">
              <span className="text-text-secondary">
                {barrierState === "LOCKED_ALERT" ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-error">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    Cổng đang bị chặn an ninh
                  </span>
                ) : barrierState === "OPEN" ? (
                  <span className="font-semibold text-success">Thanh chắn đang nâng — Mời xe đi qua</span>
                ) : (
                  <span>Thanh chắn đang hạ chờ xác thực</span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setBarrierState((s) => (s === "OPEN" ? "CLOSED" : "OPEN"))}
                className="rounded border border-border-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary-navy"
              >
                {barrierState === "OPEN" ? "Hạ cần thủ công" : "Nâng cần thử"}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface-bg p-4">
            <CapacityBar snapshot={currentLot} />
            <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-4">
              <div>Sức chứa: <strong>{currentLot.capacity}</strong></div>
              <div>Hiện diện: <strong>{currentLot.present}</strong></div>
              <div>Giữ chỗ: <strong>{currentLot.held}</strong></div>
              <div>Còn trống: <strong className="text-action-blue">{available}</strong></div>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-text-secondary">
              Nhật ký sự kiện cổng thời gian thực
            </h3>
            <ul role="status" aria-live="polite" className="flex max-h-64 flex-col gap-2 overflow-y-auto pr-1">
              {logs.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-2.5 rounded-xl border border-border-default bg-surface-bg p-3 text-xs"
                >
                  <CheckCircle2
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      item.status === "ERROR"
                        ? "text-error"
                        : item.status === "WARNING"
                          ? "text-warning"
                          : item.status === "PENDING"
                            ? "text-action-blue"
                            : "text-success"
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-text-secondary">
                      <span className="font-semibold text-primary-navy">{item.lane}</span>
                      <span className="font-mono">{item.time}</span>
                    </div>
                    <p className="mt-0.5 text-text-main">{item.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}
