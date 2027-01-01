"use client";

// SRS Traceability: A05-A06 (Vehicle Entry/Exit, PAID !== EXITED, FR-M3-04 Plate + QR + Theft-Lock), A16 (Camera Evidence)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Monitor, QrCode, ShieldAlert, WifiOff, X } from "lucide-react";
import { AlertBanner } from "@smartpark/ui";
import { useGateEvidence } from "../hooks/useGateEvidence";
import { gatePresentation, type GateWorkspace } from "../types/gate-workspace";
import { useGateLaneState } from "../hooks/useGateLaneState";
import type { ExitLaneForm, GateLaneFeedback } from "../types/gate-lane-state";
import { GateEvidenceDraftPanel, GateEvidenceUploadStatus } from "../components/GateEvidenceDraftPanel";
import { SessionEvidenceDialog } from "../components/SessionEvidenceDialog";
import { PartnerSessionList } from "../components/PartnerSessionList";
import { formatPartnerFee, hasConfirmedPricing, isPartnerSessionClosed, pendingPricingMessage } from "../types/session-state";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";

const LiveCameraScanner = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.LiveCameraScanner),
  { ssr: false }
);

const emptyExitForm: ExitLaneForm = { plate: "", selectedSessionId: "", qrToken: "", manualOverride: false, overrideReason: "" };

export default function PartnerOperationsPage() {
  const {
    sessions, sessionsConfirmed, canActOnSession, canSettleSession, loadState, reloadSessions,
    offlineMode,
    setOfflineMode,
    markSessionPaidLive,
    confirmVehicleExitedLive,
    currentUser, selectedLotId, role, backendConnected, readGateWorkspace, requestPlateOcrLive, gateWorkspaceRevision, liveCapabilities,
  } = usePartner();

  const ownerScope = JSON.stringify([currentUser?.userId ?? "", selectedLotId, role, backendConnected, offlineMode,
    Boolean(currentUser?.grants.some(grant => grant.lotId === selectedLotId && grant.role === role))]);
  const workspaceKey = JSON.stringify([ownerScope, gateWorkspaceRevision, liveCapabilities?.lotId === selectedLotId ? liveCapabilities.configVersion : null]);
  const [workspaceResult, setWorkspaceResult] = useState<{ key: string; workspace: GateWorkspace | null } | null>(null);
  useEffect(() => {
    let active = true;
    if (!backendConnected || offlineMode || loadState.lots !== "ready" || !currentUser?.userId || !selectedLotId) return;
    void readGateWorkspace(selectedLotId, role).then(workspace => { if (active) setWorkspaceResult({ key: workspaceKey, workspace }); });
    return () => { active = false; };
  }, [workspaceKey, backendConnected, offlineMode, loadState.lots, selectedLotId, role, currentUser?.userId, readGateWorkspace]);
  const cameraPolicy = gatePresentation(workspaceResult?.key === workspaceKey && loadState.lots === "ready" ? workspaceResult.workspace : null);
  const [captureChoice, setCaptureChoice] = useState<"QR" | "PHOTO">("QR");
  const lane = useGateLaneState("EXIT", ownerScope, emptyExitForm);
  const { form, pending, feedback, cameraRevision, analysisRevision } = lane.state;
  const { selectedSessionId, plate: exitPlate, qrToken, manualOverride, overrideReason } = form;
  const busy = pending !== null;
  const { setFeedback, resetForm, isBusy } = lane;

  const openSessions = sessions.filter((s) => !isPartnerSessionClosed(s.state));
  const selectedSession =
    openSessions.find((s) => s.id === selectedSessionId) ?? null;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const hasSelection = selectedSession !== null && (sessionsConfirmed || loadState.sessions === "loading" || loadState.lots === "loading");
  const selectedActionable = sessionsConfirmed && selectedSession !== null && canActOnSession(selectedSession.id);
  const pricingPending = selectedSession?.pricingStatus === "PENDING_CALCULATION";
  const selectedSettleReady = selectedActionable && selectedSession !== null && canSettleSession(selectedSession.id);
  const priorRequestPending = lane.state.retired.some(lock => lock.correlation === selectedSessionId);
  const evidence = useGateEvidence("EXIT",selectedSession?.id??"",exitPlate);
  const qrAllowed = evidence.authorized && cameraPolicy.qr;
  const photoAllowed = evidence.authorized && cameraPolicy.photo;
  const ocrAllowed = evidence.authorized && cameraPolicy.ocr;
  const photoOnly = !ocrAllowed && photoAllowed && (!qrAllowed || captureChoice === "PHOTO");
  const scannerAvailable = ocrAllowed || qrAllowed || photoOnly;
  const viewerKey=`${currentUser?.userId??""}|${selectedLotId}|${role}|${evidence.authorized?"online":"blocked"}`;
  const [viewer,setViewer]=useState<{key:string;id:string;plate:string}|null>(null);
  const showViewer=sessionsConfirmed&&evidence.authorized&&viewer?.key===viewerKey;
  function openEvidence(session:{id:string;plate:string}){if(!evidence.authorized){setFeedback({tone:"error",text:"Chưa có quyền hoặc kết nối để xem ảnh."});return;}setViewer({key:viewerKey,id:session.id,plate:session.plate});}
  useEffect(()=>{setViewer(null);},[viewerKey,backendConnected,sessionsConfirmed]);
  const resetSelection = useCallback(() => { resetForm(); }, [resetForm]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!hasSelection) {
      if (dialog.open) dialog.close();
      // A reload may remove a selected session, even when its ID could reappear later.
      if (selectedSessionId) resetSelection();
    } else if (!dialog.open) {
      dialog.showModal();
      titleRef.current?.focus();
    }
  }, [hasSelection, selectedSessionId, resetSelection]);

  function closeDetails() {
    if (isBusy()) return;
    dialogRef.current?.close();
    resetSelection();
  }

  function selectSessionForExit(sessionId: string, plate: string, ticketQr: string, requiresSmartPassQr: boolean) {
    if (isBusy() || !canActOnSession(sessionId)) return;
    lane.selectForm({ selectedSessionId: sessionId, plate, qrToken: requiresSmartPassQr || !canSettleSession(sessionId) ? "" : ticketQr,
      manualOverride: false, overrideReason: "" });
  }

  function canUseScanner(sessionId: string) {
    return selectedSessionId === sessionId && canSettleSession(sessionId) && lane.canUseCamera(lane.cameraTicket);
  }

  async function handleStep1Pay() {
    if (!selectedSession || !canSettleSession(selectedSession.id)) return;
    const operation = lane.beginOperation("PAY", selectedSession.id);
    if (!operation) return;
    const values = operation.form;
    let outcome: GateLaneFeedback;
    try {
      const res = await markSessionPaidLive(operation.correlation, {
        exitPlate: values.plate,
        qrToken: values.manualOverride ? undefined : values.qrToken,
        manualOverrideReason: values.manualOverride ? values.overrideReason : undefined,
      });
      outcome = { tone: res.ok ? "success" : "error", text: res.message };
    } catch {
      outcome = { tone: "error", text: "Không thể xác nhận kết quả thu phí. Hãy kiểm tra trạng thái phiên trước khi thử lại." };
    }
    lane.finishOperation(operation, outcome);
  }

  async function handleStep2Exit() {
    if (!selectedSession || !canSettleSession(selectedSession.id)) return;
    const operation = lane.beginOperation("EXIT", selectedSession.id);
    if (!operation) return;
    const values = operation.form;
    const captured = evidence.snapshotForCommit();
    let outcome: GateLaneFeedback;
    try {
      const res = await confirmVehicleExitedLive(operation.correlation, {
        exitPlate: values.plate,
        qrToken: values.manualOverride ? undefined : values.qrToken,
        manualOverrideReason: values.manualOverride ? values.overrideReason : undefined,
      });
      outcome = { tone: res.ok ? "success" : "error", text: res.message };
      if (res.ok && lane.isCurrentOperation(operation)) {
        evidence.afterCommit(captured,res.session);
        dialogRef.current?.close();
        resetSelection();
      }
    } catch {
      outcome = { tone: "error", text: "Không thể xác nhận kết quả xe ra. Hãy kiểm tra trạng thái phiên trước khi thử lại." };
    }
    lane.finishOperation(operation, outcome);
  }

  return (
    <PartnerShell
      title="Vận hành bãi xe & Cổng vào/ra"
      actions={
        <>
          <button
            type="button"
            onClick={() => setOfflineMode(!offlineMode)}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-md border px-3.5 text-label-sm ${
              offlineMode
                ? "border-warning bg-warning-bg text-on-warning-bg"
                : "border-border-strong bg-surface text-text-main"
            }`}
          >
            <WifiOff className="h-4 w-4" aria-hidden="true" />
            <span>{offlineMode ? "Tắt chế độ Ngoại tuyến" : "Giả lập mất mạng"}</span>
          </button>
          <Link href="/operations/handover"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-strong bg-surface px-3.5 text-label-sm text-text-main">
            <span>Bàn giao ca</span>
          </Link>
          <Link
            href="/gate/simulator"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-primary-navy px-4 text-label-sm text-white"
          >
            <Monitor className="h-4 w-4" aria-hidden="true" />
            <span>Mở giả lập cổng</span>
          </Link>
        </>
      }
    >
      <PartnerSessionList
        sessions={sessions}
        selectedSessionId={selectedSessionId}
        loadStatus={loadState.sessions}
        confirmed={sessionsConfirmed}
        canActOnSession={canActOnSession}
        onRetry={() => void reloadSessions()}
        onSelect={(session) => selectSessionForExit(session.id, session.plate, session.ticketQrCode, session.requiresSmartPassQr)}
        onEvidence={openEvidence}
      />
      {feedback ? <AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner> : null}
      <GateEvidenceUploadStatus flow={evidence} onView={openEvidence}/>
      {showViewer&&viewer&&<SessionEvidenceDialog key={`${viewerKey}|${viewer.id}`} session={viewer} scope={{lotId:selectedLotId,operatorId:currentUser?.userId??""}} onClose={()=>setViewer(null)}/>}

      <dialog
        ref={dialogRef}
        aria-labelledby="exit-details-title"
        onCancel={(event) => { event.preventDefault(); closeDetails(); }}
        className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-5xl overflow-y-auto rounded-xl border border-border-default bg-surface p-4 text-text-main shadow-xl backdrop:bg-primary-navy/50 sm:p-6"
      >
        <div className="sticky top-0 z-10 mb-3 flex items-center justify-between gap-3 bg-surface py-2">
          <h2 ref={titleRef} tabIndex={-1} id="exit-details-title" className="min-w-0 break-words font-title text-lg font-bold text-primary-navy">
            Xử lý ra cổng {selectedSession ? `• ${selectedSession.plate}` : ""}
          </h2>
          <button type="button" aria-label="Đóng chi tiết" disabled={busy} onClick={closeDetails} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-border-strong">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      <AlertBanner tone="info" title="Xác thực 2 yếu tố bắt buộc tại cổng ra (Biển số + Mã QR)">
        Mọi lượt xe ra khỏi bãi phải <strong>đối chiếu khớp biển số vào/ra</strong>, <strong>quét mã QR</strong> (SmartPass QR động 60s của tài xế Go hoặc QR vé lượt cho khách vãng lai) và <strong>không bị bật Khóa chống trộm</strong>. Thanh toán (Bước 1) luôn tách biệt với xác nhận xe qua cổng (Bước 2).
      </AlertBanner>

        {feedback ? <AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner> : null}
        {pricingPending && <AlertBanner tone="warning">{pendingPricingMessage} <button type="button" disabled={busy} onClick={() => void reloadSessions()} className="ml-2 min-h-11 underline">Tải lại phí</button></AlertBanner>}
        {!selectedActionable ? <AlertBanner tone="warning">Đang chờ xác nhận lại phiên xe; chưa thể xử lý cổng ra.</AlertBanner> : null}
        {priorRequestPending ? <AlertBanner tone="warning">Phiên này vẫn đang chờ kết quả thao tác trước. Chưa gửi lại yêu cầu.</AlertBanner> : null}

        <div className="my-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-title text-base font-semibold text-primary-navy">
              Trạm kiểm soát cổng ra — Quét Biển số &amp; Mã QR
            </h2>
            <p className="text-xs text-text-secondary">
              Chọn phiên xe đang gửi bên dưới hoặc nhập trực tiếp biển số + mã QR từ điện thoại khách hàng để xác thực với Backend.
            </p>
          </div>
          {selectedSession?.theftLocked ? (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-error-bg px-3 py-1.5 text-xs font-bold text-error">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
              XE ĐANG BẬT KHÓA CHỐNG TRỘM — CẤM MỞ CỔNG
            </span>
          ) : null}
        </div>

        {!selectedSession ? (
          <p className="text-sm text-text-secondary">Hiện không có phiên xe nào đang chờ xử lý tại bãi.</p>
        ) : (
          <div className="grid grid-cols-1 gap-4 min-[1280px]:grid-cols-12" aria-busy={!selectedActionable}>
            <div className="flex flex-col gap-3 min-[1280px]:col-span-4">
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold">Phiên xe đang xử lý</span>
                <select
                  value={selectedSession.id} disabled={busy || !selectedActionable}
                  onChange={(e) => {
                    const found = openSessions.find((x) => x.id === e.target.value);
                    if (found) {
                      selectSessionForExit(found.id, found.plate, found.ticketQrCode, found.requiresSmartPassQr);
                    }
                  }}
                  className="min-h-[42px] rounded-md border border-border-strong bg-surface px-3 text-sm font-mono"
                >
                  {openSessions.filter(s => s.id === selectedSession.id || canActOnSession(s.id)).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.plate} — {s.customer} ({s.pricingStatus === "PENDING_CALCULATION" ? "Chờ tính phí" : s.state === "PAID_PENDING_EXIT" ? "Đã thu phí" : "Đang gửi"})
                    </option>
                  ))}
                </select>
              </label>

              <div className="rounded-lg border border-border-default bg-surface-bg p-3 text-xs">
                <p className="mb-2 font-semibold text-primary-navy">{pricingPending ? "Chờ tính phí" : selectedSession.state === "PAID_PENDING_EXIT" ? "Đã thanh toán • Chờ xe qua cổng" : "Đang gửi xe"}</p>
                <p className="mb-2 font-semibold">Phí gửi xe: {formatPartnerFee(selectedSession)}</p>
                <div className="flex justify-between">
                  <span className="text-text-secondary">Loại xác thực QR:</span>
                  <span className="font-semibold text-primary-navy">
                    {selectedSession.requiresSmartPassQr ? "SmartPass QR động (App Go)" : "QR Vé lượt tại bãi"}
                  </span>
                </div>
                {!selectedSession.requiresSmartPassQr ? (
                  <div className="mt-1 flex justify-between">
                    <span className="text-text-secondary">Mã QR vé lượt đã cấp:</span>
                    <span className="font-mono font-bold text-action-blue">{selectedSession.ticketQrCode}</span>
                  </div>
                ) : null}
                <div className="mt-1 flex justify-between">
                  <span className="text-text-secondary">Trạng thái QR cổng ra:</span>
                  <span className={selectedSession.exitQrVerified ? "font-semibold text-success" : "font-semibold text-warning-text"}>
                    {selectedSession.exitQrVerified ? "Đã xác thực QR ✓" : "Chưa quét QR"}
                  </span>
                </div>
              </div>

              {selectedSettleReady && !ocrAllowed && photoAllowed && qrAllowed && <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn mục đích dùng camera">
                <button type="button" aria-pressed={!photoOnly} onClick={() => setCaptureChoice("QR")} className="min-h-11 rounded-lg border px-3 text-sm">Quét mã QR</button>
                <button type="button" aria-pressed={photoOnly} onClick={() => setCaptureChoice("PHOTO")} className="min-h-11 rounded-lg border px-3 text-sm">Chụp ảnh xe</button>
              </div>}
              {selectedSettleReady && !scannerAvailable && <p className="rounded-lg bg-surface-bg p-3 text-sm">Chưa xác nhận tính năng camera cho bãi này. Nhập biển số và mã vé trực tiếp.</p>}
              {selectedSettleReady && scannerAvailable ? <LiveCameraScanner
                key={`${viewerKey}|${selectedSession.id}|${ocrAllowed ? qrAllowed ? "OCR-QR" : "OCR" : photoOnly ? "PHOTO" : "QR"}`}
                title={ocrAllowed ? qrAllowed ? "Camera cổng (Quét QR + Đọc biển số OCR)" : "Camera đọc biển số OCR và chụp ảnh xe" : photoOnly ? "Camera chụp ảnh phương tiện" : "Camera quét mã QR"}
                openButtonLabel={ocrAllowed ? qrAllowed ? "Mở Camera quét QR / Đọc biển số" : "Mở Camera đọc biển số" : photoOnly ? "Mở Camera chụp ảnh xe" : "Mở Camera quét QR"}
                enableQrScan={qrAllowed && !photoOnly}
                enablePlateOcr={ocrAllowed}
                rejectQrEvidence={ocrAllowed || photoOnly}
                requestPlateOcr={(image, signal) => requestPlateOcrLive({ lotId: selectedLotId, operatorId: currentUser?.userId ?? "", role }, image, signal)}
                compact
                onQrDetected={(code) => {
                  if (qrAllowed && !photoOnly && canUseScanner(selectedSession.id) && !manualOverride && !selectedSession.exitQrVerified) {
                    lane.patchForm({ qrToken: code });
                    setFeedback({ tone: "success", text: "Camera đã đọc được mã QR." });
                  }
                }}
                analysisContextKey={`${cameraRevision}|${analysisRevision}|${selectedSettleReady}`}
                onPlateDetected={(detectedPlate) => {
                  if (!canUseScanner(selectedSession.id) || !lane.canUseAnalysis(lane.analysisTicket) || !ocrAllowed) return;
                  const normalize = (value: string) => value.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
                  if (normalize(detectedPlate) !== normalize(selectedSession.plate)) {
                    setFeedback({ tone: "warning", text: "Gợi ý OCR khác phiên đang chọn. Hãy kiểm tra và chọn phiên phù hợp; ảnh chưa được chuyển sang phiên khác." });
                    return;
                  }
                  lane.patchForm({ plate: detectedPlate });
                  setFeedback({ tone: "info", text: "Đã dùng gợi ý OCR cho phiên đang chọn. Hãy kiểm tra biển số và xác nhận ảnh riêng." });
                }}
                onSnapshotDiscard={() => { if (canUseScanner(selectedSession.id) && (ocrAllowed || photoOnly)) evidence.discardDraft(); }}
                onSnapshot={(dataUrl) => {
                  if (!canUseScanner(selectedSession.id) || (!ocrAllowed && !photoOnly)) return;
                  void evidence.capture(dataUrl);
                }}
              /> : null}
              <GateEvidenceDraftPanel flow={evidence} busy={busy || !selectedSettleReady}/>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 min-[1280px]:col-span-5">
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold">1. Biển số quét tại cổng ra *</span>
                <input
                  type="text"
                  value={exitPlate}
                  disabled={busy || !selectedSettleReady}
                  onChange={(e) => lane.patchForm({ plate: e.target.value })}
                  placeholder="Nhập/quét lại biển số (VD: 29B1-888.99)"
                  className="min-h-[42px] rounded-md border border-border-strong px-3 font-mono text-sm uppercase"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="inline-flex items-center gap-1 font-semibold">
                  <QrCode className="h-3.5 w-3.5 text-action-blue" aria-hidden="true" />
                  <span>2. Mã QR SmartPass / Vé lượt *</span>
                </span>
                <input
                  type="text"
                  disabled={busy || !selectedSettleReady || manualOverride || selectedSession.exitQrVerified}
                  value={selectedSession.exitQrVerified ? "ĐÃ XÁC THỰC QR" : qrToken}
                  onChange={(e) => lane.patchForm({ qrToken: e.target.value })}
                  placeholder={selectedSession.requiresSmartPassQr ? "Dán mã SP-QR-... từ SmartPark Go" : selectedSession.ticketQrCode}
                  className="min-h-[42px] rounded-md border border-border-strong px-3 font-mono text-sm disabled:bg-surface-bg"
                />
              </label>

              <div className="sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-xs text-text-secondary">
                  <input
                    type="checkbox"
                    checked={manualOverride}
                    disabled={busy || !selectedSettleReady}
                    onChange={(e) => lane.patchForm({ manualOverride: e.target.checked })}
                    className="h-4 w-4 rounded border-border-strong"
                  />
                  <span>Ngoại lệ khẩn cấp (khách mất điện thoại / mất vé giấy — bắt buộc ghi lý do kiểm toán)</span>
                </label>
                {manualOverride ? (
                  <input
                    type="text"
                    value={overrideReason}
                    disabled={busy || !selectedSettleReady}
                    onChange={(e) => lane.patchForm({ overrideReason: e.target.value })}
                    placeholder="Nhập lý do ngoại lệ tối thiểu 10 ký tự (VD: Đã đối chiếu CCCD và giấy đăng ký xe gốc)"
                    className="mt-2 min-h-[40px] w-full rounded-md border border-warning bg-warning-bg/30 px-3 text-xs"
                  />
                ) : null}
              </div>
            </div>

            <div className="flex flex-col justify-end gap-2 min-[1280px]:col-span-3">
              {pricingPending || ((selectedSession.state === "ACTIVE" || selectedSession.state === "AWAITING_PAYMENT") && hasConfirmedPricing(selectedSession) && selectedSession.fee > 0) ? (
                <button
                  type="button"
                  disabled={busy || !selectedSettleReady || priorRequestPending}
                  onClick={handleStep1Pay}
                  className="min-h-[44px] w-full rounded-md bg-brand-yellow px-4 text-xs font-bold text-on-brand-yellow hover:opacity-90 disabled:opacity-50"
                >
                  {busy ? "Đang xác thực..." : `Bước 1: Xác thực & Thu phí (${formatPartnerFee(selectedSession)})`}
                </button>
              ) : null}
              <button
                type="button"
                disabled={busy || !selectedSettleReady || priorRequestPending}
                onClick={handleStep2Exit}
                className="min-h-[44px] w-full rounded-md bg-action-blue px-4 text-xs font-bold text-white hover:bg-action-blue-hover disabled:opacity-50"
              >
                {busy ? "Đang xử lý..." : "Bước 2: Xác nhận xe qua cổng ra"}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </PartnerShell>
  );
}
