"use client";

// SRS Traceability: G01 (Live Gate Control Station — Real PG Entry/Exit, 2-Factor Plate+QR, ISO Ticket QR, Visual Barrier & G02 Sync)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, ExternalLink, MapPin, QrCode, Ticket, Wifi, WifiOff } from "lucide-react";
import { AlertBanner, CapacityBar, StatusBadge, computeAvailableCapacity, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";
import { formatPartnerFee, hasConfirmedPricing, isPartnerSessionClosed, pendingPricingMessage, type PartnerSession } from "../types/session-state";
import { walkInEntryUiEnabled } from "../api/walk-in-entry";
import { WalkInBaseEstimatePanel } from "../components/WalkInBaseEstimatePanel";
import { useGateEvidence } from "../hooks/useGateEvidence";
import { useGateCameraOwner, useGateLaneState } from "../hooks/useGateLaneState";
import { normalizeEvidencePlate } from "../api/gate-evidence";
import type { EntryLaneForm, ExitLaneForm, GateLaneDirection } from "../types/gate-lane-state";
import { GateEvidenceDraftPanel, GateEvidenceUploadStatus } from "../components/GateEvidenceDraftPanel";
import { SessionEvidenceDialog } from "../components/SessionEvidenceDialog";
import { PartnerLaneFocus } from "../components/PartnerLaneFocus";
import { gatePresentation, type GateWorkspace } from "../types/gate-workspace";
import { PartnerLaneBarrier } from "../components/PartnerLaneBarrier";
import { bindGateLivePublisher, type GateLivePublisher } from "@/features/parking/api/gate-live-channel";

const LiveCameraScanner = dynamic(() => import("@smartpark/ui").then(mod => mod.LiveCameraScanner), { ssr: false });
const RealQrCode = dynamic(() => import("@smartpark/ui").then(mod => mod.RealQrCode), { ssr: false });
const laneNames = { ENTRY: "Cổng vào 01 — Làn xe máy", EXIT: "Cổng ra 01 — Làn hỗn hợp" } as const;
const entryInitial: EntryLaneForm = { plate: "", vehicleType: "Xe máy" };
const exitInitial: ExitLaneForm = { plate: "", selectedSessionId: "", qrToken: "", manualOverride: false, overrideReason: "" };

interface GateLogItem { id: string; time: string; lane: string; status: "SUCCESS" | "PENDING" | "WARNING" | "ERROR"; message: string }
interface IssuedTicketCard { sessionId: string; plate: string; vehicleType: string; ticketQrCode: string; entryTime: string; lotName: string }

const exitFormFor = (session: PartnerSession): ExitLaneForm => ({
  selectedSessionId: session.id, plate: session.plate, qrToken: session.requiresSmartPassQr || !hasConfirmedPricing(session) ? "" : session.ticketQrCode,
  manualOverride: false, overrideReason: "",
});

export default function GateSimulatorPage() {
  const {
    lots, selectedLotId, setSelectedLotId, currentLot, sessions, sessionsConfirmed, canActOnSession, canSettleSession, loadState, reloadSessions,
    offlineMode, setOfflineMode, offlineQueueCount, recordVehicleEntryLive, markSessionPaidLive, confirmVehicleExitedLive,
    currentUser, role, backendConnected, readGateWorkspace, requestPlateOcrLive, liveCapabilities, gateWorkspaceRevision, entryAdmission, readWalkInBaseEstimate,
  } = usePartner();

  // Bind this ephemeral publisher to the current authenticated operator, role and lot.
  const gatePublisherRef = useRef<GateLivePublisher | null>(null);
  const gateActorId = currentUser?.userId ?? "";
  const gateActorGranted = Boolean(currentUser?.grants.some(grant => grant.lotId === selectedLotId && grant.role === role));
  const publisherAllowed = backendConnected && !offlineMode && gateActorGranted && Boolean(gateActorId) &&
    currentLot.id === selectedLotId && (loadState.lots === "ready" || loadState.lots === "loading");
  useEffect(() => {
    if (!publisherAllowed) return;
    const publisher = bindGateLivePublisher({ actorId: gateActorId, actorRole: role, lotId: selectedLotId });
    gatePublisherRef.current = publisher;
    return () => { gatePublisherRef.current = null; publisher.close(); };
  }, [publisherAllowed, gateActorId, role, selectedLotId]);

  const ownerScope = JSON.stringify([currentUser?.userId ?? "", selectedLotId, role, backendConnected, offlineMode,
    Boolean(currentUser?.grants.some(grant => grant.lotId === selectedLotId && grant.role === role))]);
  const [workspaceResult, setWorkspaceResult] = useState<{ scope: string; workspace: GateWorkspace | null } | null>(null);
  const [workspaceRetry, setWorkspaceRetry] = useState(0);
  const workspaceKey = JSON.stringify([ownerScope, gateWorkspaceRevision, liveCapabilities?.lotId === selectedLotId ? liveCapabilities.configVersion : null, workspaceRetry]);
  const workspaceGeneration = useRef({ key: workspaceKey, epoch: 0 });
  if (workspaceGeneration.current.key !== workspaceKey) workspaceGeneration.current = { key: workspaceKey, epoch: workspaceGeneration.current.epoch + 1 };
  const workspaceScope = JSON.stringify([workspaceKey, workspaceGeneration.current.epoch]);
  useEffect(() => {
    let active = true;
    if (!backendConnected || offlineMode || loadState.lots !== "ready" || !selectedLotId || !currentUser?.userId) return;
    void readGateWorkspace(selectedLotId, role).then(workspace => { if (active) setWorkspaceResult({ scope: workspaceScope, workspace }); });
    return () => { active = false; };
  }, [workspaceScope, readGateWorkspace, loadState.lots, backendConnected, offlineMode, selectedLotId, role, currentUser?.userId]);
  const workspace = workspaceResult?.scope === workspaceScope && backendConnected && !offlineMode && (loadState.lots === "ready" || loadState.lots === "loading")
    ? workspaceResult.workspace : null;
  const policy = gatePresentation(workspace);
  const livePolicy = useRef(policy);
  livePolicy.current = policy;
  const [captureChoice, setCaptureChoice] = useState<"QR" | "PHOTO">("QR");
  const captureMode = policy.ocr ? "COMBINED" : policy.qr && (!policy.photo || captureChoice === "QR") ? "QR" : policy.photo ? "PHOTO" : null;
  const entryLane = useGateLaneState("ENTRY", ownerScope, entryInitial);
  const exitLane = useGateLaneState("EXIT", ownerScope, exitInitial);
  const { plate: entryPlate, vehicleType } = entryLane.state.form;
  const { selectedSessionId: selectedExitSessionId, plate: exitPlate, qrToken: exitQrToken, manualOverride, overrideReason } = exitLane.state.form;
  const entryBusy = entryLane.state.pending !== null, exitBusy = exitLane.state.pending !== null;
  const anyBusy = entryBusy || exitBusy;
  const entryPriorRequestPending = entryLane.state.retired.some(lock => lock.correlation === normalizeEvidencePlate(entryPlate));
  const exitPriorRequestPending = exitLane.state.retired.some(lock => lock.correlation === selectedExitSessionId);
  const [entryBarrierChoice, setEntryAutoBarrier] = useState(true);
  const [exitBarrierChoice, setExitAutoBarrier] = useState(true);
  const entryAutoBarrier = policy.barrierSimulation && entryBarrierChoice;
  const exitAutoBarrier = policy.barrierSimulation && exitBarrierChoice;
  const [ticketRecord, setTicketRecord] = useState<{ epoch: number; ticket: IssuedTicketCard } | null>(null);
  const issuedTicket = ticketRecord?.epoch === entryLane.state.ownerEpoch ? ticketRecord.ticket : null;
  const [logState, setLogState] = useState<{ epoch: number; items: GateLogItem[] }>({ epoch: entryLane.state.ownerEpoch, items: [] });
  const logSequence = useRef(0);
  const logs = logState.epoch === entryLane.state.ownerEpoch ? logState.items : [];

  // The selected item remains explicit; a temporary re-read must not reset an operator's plate or QR.
  const activeSessions = useMemo(() => sessionsConfirmed ? sessions.filter(s => !isPartnerSessionClosed(s.state) && canActOnSession(s.id)) : [],
    [sessions, sessionsConfirmed, canActOnSession]);
  const selectedExitSession = activeSessions.find(s => s.id === selectedExitSessionId) ?? null;
  const selectedActionable = Boolean(selectedExitSession && sessionsConfirmed && canActOnSession(selectedExitSession.id));
  const pricingPending = selectedExitSession?.pricingStatus === "PENDING_CALCULATION";
  const selectedSettleReady = selectedActionable && selectedExitSession !== null && canSettleSession(selectedExitSession.id);
  const { setBarrier: setExitBarrier } = exitLane;
  useEffect(() => { if (pricingPending) setExitBarrier(selectedExitSession?.theftLocked ? "LOCKED_ALERT" : "CLOSED"); }, [pricingPending, selectedExitSession?.theftLocked, setExitBarrier]);
  const entryReady = Boolean(currentLot.id && currentLot.id === selectedLotId && entryAdmission === "allowed" && (offlineMode || (backendConnected && loadState.lots === "ready" && policy.manualEntry)));
  const { resetForm: resetExitForm } = exitLane;
  useEffect(() => {
    if (exitBusy || !selectedExitSessionId) return;
    if ((sessionsConfirmed && !selectedExitSession) ||
      (!sessionsConfirmed && loadState.sessions !== "loading" && loadState.lots !== "loading")) resetExitForm();
  }, [exitBusy, selectedExitSession, selectedExitSessionId, sessionsConfirmed, loadState.sessions, loadState.lots, resetExitForm]);

  function selectExitById(id: string) {
    const found = activeSessions.find(s => s.id === id);
    if (found && canActOnSession(found.id)) exitLane.selectForm(exitFormFor(found), found.theftLocked ? "LOCKED_ALERT" : "CLOSED");
    else if (!id && !exitLane.isBusy()) exitLane.selectForm(exitInitial);
  }

  // Each draft, confirmation, committed upload/retry and image generation stays in its own fixed lane.
  const entryEvidence = useGateEvidence("ENTRY", "", entryPlate);
  const exitEvidence = useGateEvidence("EXIT", selectedExitSessionId, exitPlate);
  useEffect(() => { if (policy.confirmed && !policy.photo) { entryEvidence.discardDraft(); exitEvidence.discardDraft(); } }, [policy.confirmed, policy.photo]); // eslint-disable-line react-hooks/exhaustive-deps
  const cameraOwner = useGateCameraOwner("ENTRY");
  const direction = cameraOwner.lease.lane ?? "ENTRY";
  function focusLane(next: GateLaneDirection) { cameraOwner.claim(next); }
  const focusedLane = direction === "ENTRY" ? entryLane : exitLane;
  const focusedEvidence = direction === "ENTRY" ? entryEvidence : exitEvidence;
  const focusedBusy = direction === "ENTRY" ? entryBusy : exitBusy;
  const scannerScopeKey = `${workspaceScope}|${captureMode}|${cameraOwner.lease.revision}|${direction}|${focusedLane.state.cameraRevision}|${direction === "EXIT" ? selectedSettleReady : true}`;
  const liveScannerScope = useRef(scannerScopeKey);
  liveScannerScope.current = scannerScopeKey;
  const canUseScanner = () => liveScannerScope.current === scannerScopeKey && cameraOwner.isCurrent(cameraOwner.lease) && focusedLane.canUseCamera(focusedLane.cameraTicket) &&
    (direction === "ENTRY" ? entryReady : Boolean(selectedExitSession && canSettleSession(selectedExitSession.id)));
  const [viewer, setViewer] = useState<{ epoch: number; id: string; plate: string } | null>(null);
  useEffect(() => { setViewer(null); }, [ownerScope]);
  function openEvidence(lane: GateLaneDirection, session: { id: string; plate: string }) {
    const flow = lane === "ENTRY" ? entryEvidence : exitEvidence;
    const controller = lane === "ENTRY" ? entryLane : exitLane;
    if (!flow.authorized) { controller.setFeedback({ tone: "warning", text: "Chưa có quyền hoặc kết nối để xem ảnh." }); return; }
    setViewer({ epoch: entryLane.state.ownerEpoch, ...session });
  }

  const available = computeAvailableCapacity(currentLot);
  const capacityConfirmed = backendConnected && !offlineMode && offlineQueueCount === 0 && loadState.lots === "ready" && currentLot.id === selectedLotId;
  function appendLog(lane: GateLaneDirection, status: GateLogItem["status"], message: string) {
    const now = new Date().toLocaleTimeString("vi-VN", { hour12: false });
    const epoch = entryLane.state.ownerEpoch;
    const item = { id: `LOG-${Date.now()}-${++logSequence.current}`, time: now, lane: laneNames[lane], status, message };
    setLogState(prev => ({ epoch, items: [item, ...(prev.epoch === epoch ? prev.items.slice(0,14) : [])] }));
  }

  function broadcastToKiosk(lane: GateLaneDirection, params: {
    status: "IDLE" | "ENTRY_WELCOME" | "AWAITING_PAYMENT" | "PAID_OPEN_BARRIER" | "EXITED_GOODBYE" | "ALERT_BLOCKED";
    plate: string; entryTime: string; fee: number | null; sessionCode: string; headline: string; instruction: string;
    qrPayload?: string; qrCaption?: string; barrierOpen: boolean;
  }) {
    // Existing G02 channel shows the latest event, tagged with its originating lane.
    if (!publisherAllowed) return;
    gatePublisherRef.current?.publish({ updatedAt: new Date().toISOString(), lotId: currentLot.id, lotName: currentLot.name,
      lane: laneNames[lane], ...params });
  }

  async function handleConfirmEntryLive() {
    if (!entryPlate.trim()) { entryLane.setFeedback({ tone: "error", text: "Vui lòng nhập biển số xe cần cho vào bãi." }); return; }
    if (!entryReady) return;
    const operation = entryLane.beginOperation("ENTRY", normalizeEvidencePlate(entryPlate));
    if (!operation) return;
    const captured = policy.photo ? entryEvidence.snapshotForCommit() : { ...entryEvidence.snapshotForCommit(), draft: null };
    const values = operation.form;
    setTicketRecord(null);
    let res: Awaited<ReturnType<typeof recordVehicleEntryLive>>;
    try { res = await recordVehicleEntryLive(values.plate, values.vehicleType); }
    catch { entryLane.finishOperation(operation, { tone: "error", text: "Chưa xác nhận được phiên xe vào. Kiểm tra phiên trước khi thử lại." }); return; }
    if (!entryLane.isCurrentOperation(operation)) { entryLane.finishOperation(operation, null); return; }
    if (!res.ok) {
      if (!entryLane.finishOperation(operation, { tone: "error", text: res.message })) return;
      entryLane.setBarrier("LOCKED_ALERT"); appendLog("ENTRY", "ERROR", res.message);
      broadcastToKiosk("ENTRY", { status: "ALERT_BLOCKED", plate: values.plate.trim().toUpperCase(), entryTime: "—", fee: null,
        sessionCode: "TỪ CHỐI", headline: "Không thể cho xe vào bãi", instruction: res.message, barrierOpen: false });
      return;
    }
    const created = res.session;
    entryEvidence.afterCommit(livePolicy.current.photo ? captured : { ...captured, draft: null }, created);
    if (!entryLane.finishOperation(operation, { tone: created ? "success" : "info", text: res.message })) return;
    // Offline records keep their existing queue behavior, without claiming a confirmed server pass.
    if (!created) { appendLog("ENTRY", "PENDING", res.message); return; }
    const ticketQr = created.ticketQrCode ?? "";
    const normalizedPlate = created.plate;
    const entryTimeText = created.entryAt ? formatShortVnTime(created.entryAt) : "Vừa vào";
    if (ticketQr) setTicketRecord({ epoch: operation.ownerEpoch, ticket: { sessionId: created.id, plate: normalizedPlate,
      vehicleType: values.vehicleType, ticketQrCode: ticketQr, entryTime: entryTimeText, lotName: currentLot.name } });
    const showEntryBarrier = entryAutoBarrier && livePolicy.current.barrierSimulation;
    if (showEntryBarrier) {
      const barrier = entryLane.setBarrier("OPEN");
      if (barrier) window.setTimeout(() => entryLane.closeBarrier(barrier), 4000);
    }
    appendLog("ENTRY", "SUCCESS", `XE VÀO BÃI THẬT: ${normalizedPlate} (${values.vehicleType})${ticketQr ? " • Đã cấp QR vé lượt" : ""}.`);
    broadcastToKiosk("ENTRY", { status: "ENTRY_WELCOME", plate: normalizedPlate, entryTime: entryTimeText, fee: null,
      sessionCode: created.id.slice(0,8).toUpperCase(), headline: "Chào mừng quý khách — Mời xe vào bãi",
      instruction: ticketQr ? "Vui lòng chụp/lưu mã QR vé lượt để xuất trình khi ra cổng." : "Phiên gửi xe đã được ghi nhận trên hệ thống SmartPark.",
      qrPayload: ticketQr || undefined, qrCaption: ticketQr ? `MÃ QR VÉ LƯỢT • ${ticketQr}` : undefined, barrierOpen: showEntryBarrier });
  }

  function handleCameraQrScanned(code: string) {
    if (!canUseScanner() || !policy.qr || captureMode === "PHOTO") return;
    const trimmed = code.trim();
    if (!trimmed) return;
    if (direction === "ENTRY") {
      entryLane.setFeedback({ tone: "info", text: "Đã đọc mã QR. Làn vào không sử dụng mã này để đối chiếu xe ra; hãy chụp ảnh phương tiện riêng." });
      return;
    }
    if (!selectedExitSession || manualOverride || selectedExitSession.exitQrVerified) return;
    const matched = activeSessions.find(s => s.ticketQrCode && s.ticketQrCode.toUpperCase() === trimmed.toUpperCase());
    if (matched && matched.id !== selectedExitSession.id) {
      exitLane.setFeedback({ tone: "warning", text: "Mã QR vé lượt khác phiên đang chọn. Hãy chọn đúng phiên rồi quét lại; không tự đổi phiên." });
      return;
    }
    exitLane.patchForm({ qrToken: trimmed });
    exitLane.setFeedback({ tone: "info", text: "Đã đọc mã QR cho phiên đang chọn. Hãy đối chiếu biển số và xác thực với máy chủ." });
    appendLog("EXIT", "PENDING", "Camera đã đọc mã QR; chưa xác thực với máy chủ.");
    if (matched && hasConfirmedPricing(matched)) {
      const owesPayment = !matched.theftLocked && matched.fee > 0;
      broadcastToKiosk("EXIT", {
        status: matched.theftLocked ? "ALERT_BLOCKED" : "AWAITING_PAYMENT", plate: matched.plate, entryTime: matched.entryTime,
        fee: matched.fee, sessionCode: matched.id.slice(0,8).toUpperCase(),
        headline: matched.theftLocked ? "CẢNH BÁO: XE ĐANG BẬT KHÓA CHỐNG TRỘM" : owesPayment ? "Đã nhận diện xe tại làn ra — Chờ xác nhận thanh toán" : "Phí đã xác nhận 0 đồng — Không phát sinh khoản thu",
        instruction: matched.theftLocked ? "Vui lòng chờ nhân viên an ninh xác minh chủ xe." : owesPayment ? `Đối chiếu và thanh toán phí gửi xe ${formatVnd(matched.fee)} theo hướng dẫn nhân viên.` : "Không quét mã thanh toán. Vẫn phải đối chiếu biển số và mã vé với máy chủ.",
        qrPayload: owesPayment ? `SMARTPARK-PAY|${matched.id.slice(0,8).toUpperCase()}|${matched.fee}` : undefined,
        qrCaption: owesPayment ? `QR mô phỏng thanh toán • ${formatVnd(matched.fee)}` : undefined, barrierOpen: false,
      });
    }
  }

  async function handleExitStep1PayLive() {
    const session = selectedExitSession;
    if (!session || !hasConfirmedPricing(session) || !canSettleSession(session.id)) return;
    const operation = exitLane.beginOperation("PAY", session.id);
    if (!operation) return;
    const values = operation.form;
    let res: Awaited<ReturnType<typeof markSessionPaidLive>>;
    try { res = await markSessionPaidLive(operation.correlation, { exitPlate: values.plate,
      qrToken: values.manualOverride ? undefined : values.qrToken, manualOverrideReason: values.manualOverride ? values.overrideReason : undefined }); }
    catch { exitLane.finishOperation(operation, { tone: "error", text: "Chưa xác nhận được kết quả thanh toán. Kiểm tra phiên trước khi thử lại." }); return; }
    const confirmedFee = res.session?.totalFee;
    const paidConfirmed = res.ok && typeof confirmedFee === "number" && Number.isSafeInteger(confirmedFee) && confirmedFee >= 0;
    const outcomeMessage = res.ok && !paidConfirmed ? "Chưa xác nhận được số phí thanh toán. Kiểm tra phiên xe trước khi thử lại." : res.message;
    if (!exitLane.finishOperation(operation, { tone: paidConfirmed ? "success" : "error", text: outcomeMessage })) return;
    if (!paidConfirmed) {
      exitLane.setBarrier("LOCKED_ALERT"); appendLog("EXIT", "ERROR", `TỪ CHỐI CỔNG RA: ${outcomeMessage}`);
      broadcastToKiosk("EXIT", { status: "ALERT_BLOCKED", plate: values.plate.trim().toUpperCase() || session.plate,
        entryTime: session.entryTime, fee: session.fee, sessionCode: session.id.slice(0,8).toUpperCase(),
        headline: "Cổng ra bị chặn — Cần kiểm tra lại", instruction: outcomeMessage, barrierOpen: false }); return;
    }
    const showExitBarrier = exitAutoBarrier && livePolicy.current.barrierSimulation;
    if (showExitBarrier) exitLane.setBarrier("OPEN");
    appendLog("EXIT", "PENDING", res.message);
    broadcastToKiosk("EXIT", { status: "PAID_OPEN_BARRIER", plate: session.plate, entryTime: session.entryTime, fee: confirmedFee,
      sessionCode: session.id.slice(0,8).toUpperCase(), headline: "Xác thực Biển số + QR & Thanh toán thành công",
      instruction: showExitBarrier ? "Mô phỏng thanh chắn mở — Nhân viên xác nhận xe đi qua." : "Đã xác thực thanh toán. Nhân viên xác nhận xe qua cổng.", barrierOpen: showExitBarrier });
  }

  async function handleExitStep2ConfirmLive() {
    const session = selectedExitSession;
    if (!session || !hasConfirmedPricing(session) || !canSettleSession(session.id)) return;
    const operation = exitLane.beginOperation("EXIT", session.id);
    if (!operation) return;
    const values = operation.form, captured = policy.photo ? exitEvidence.snapshotForCommit() : { ...exitEvidence.snapshotForCommit(), draft: null };
    let res: Awaited<ReturnType<typeof confirmVehicleExitedLive>>;
    try { res = await confirmVehicleExitedLive(operation.correlation, { exitPlate: values.plate,
      qrToken: values.manualOverride ? undefined : values.qrToken, manualOverrideReason: values.manualOverride ? values.overrideReason : undefined }); }
    catch { exitLane.finishOperation(operation, { tone: "error", text: "Chưa xác nhận được xe ra. Kiểm tra phiên trước khi thử lại." }); return; }
    if (!exitLane.isCurrentOperation(operation)) { exitLane.finishOperation(operation, null); return; }
    if (!res.ok) {
      if (!exitLane.finishOperation(operation, { tone: "error", text: res.message })) return;
      exitLane.setBarrier("LOCKED_ALERT"); appendLog("EXIT", "ERROR", `CHẶN MỞ CỔNG: ${res.message}`);
      broadcastToKiosk("EXIT", { status: "ALERT_BLOCKED", plate: values.plate.trim().toUpperCase() || session.plate,
        entryTime: session.entryTime, fee: session.fee, sessionCode: session.id.slice(0,8).toUpperCase(),
        headline: "Không thể xác nhận xe ra khỏi bãi", instruction: res.message, barrierOpen: false }); return;
    }
    exitEvidence.afterCommit(livePolicy.current.photo ? captured : { ...captured, draft: null }, res.session);
    exitLane.resetForm();
    if (!exitLane.finishOperation(operation, { tone: "success", text: res.message })) return;
    exitLane.setBarrier("CLOSED"); appendLog("EXIT", "SUCCESS", res.message);
    broadcastToKiosk("EXIT", { status: "EXITED_GOODBYE", plate: session.plate, entryTime: session.entryTime, fee: null,
      sessionCode: session.id.slice(0,8).toUpperCase(), headline: "Xe đã ra khỏi bãi — Chúc thượng lộ bình an!",
      instruction: "Sức chứa bãi xe đã được giải phóng. Làn cổng sẵn sàng đón phương tiện tiếp theo.", barrierOpen: false });
  }

  // At most one eligible physical scanner is mounted; a lease change stops the old stream.
  // The inactive lane keeps its evidence draft and inputs, not its stale OCR suggestion.
  const scanner = direction === "EXIT" && pricingPending ? <p className="rounded-lg bg-surface-bg p-3 text-sm">Phiên đang chờ tính phí; tạm dừng quét mã và xác nhận xe ra.</p> : !captureMode ? <p className="rounded-lg bg-surface-bg p-3 text-sm">Không có tính năng camera được xác nhận cho bãi này. Nhập biển số và mã vé trực tiếp; không cần thiết bị cố định.</p> : direction === "EXIT" && !selectedSettleReady ? <p className="rounded-lg bg-surface-bg p-3 text-sm">Chọn phiên xe đã được xác nhận để bật camera làn ra. Chưa cần mở camera lúc này.</p> : focusedBusy ? <p className="rounded-lg bg-surface-bg p-3 text-xs">Làn đang xử lý. Có thể dùng camera ở làn còn lại.</p> : (
    <div className="flex flex-col gap-2">
    {!policy.ocr && policy.qr && policy.photo && <div className="flex flex-wrap gap-2" role="group" aria-label="Chọn mục đích dùng camera">
      <button type="button" aria-pressed={captureMode === "QR"} className="min-h-11 rounded-lg border px-3 text-sm" onClick={() => setCaptureChoice("QR")}>Quét mã QR</button>
      <button type="button" aria-pressed={captureMode === "PHOTO"} className="min-h-11 rounded-lg border px-3 text-sm" onClick={() => setCaptureChoice("PHOTO")}>Chụp ảnh xe</button>
    </div>}
    <p className="text-xs text-text-secondary">Camera điện thoại hoặc trình duyệt là tùy chọn. Nếu không cấp quyền, nhập trực tiếp. Không ghi nhận đã có ảnh nếu chưa chụp và lưu thành công.</p>
    <LiveCameraScanner key={scannerScopeKey} title={captureMode === "QR" ? "Camera quét mã QR" : captureMode === "PHOTO" ? "Camera chụp ảnh phương tiện" : policy.qr ? "Camera làn cổng (Quét QR + Đọc biển số OCR + Chụp ảnh)" : "Camera đọc biển số OCR và chụp ảnh xe"}
      openButtonLabel={captureMode === "QR" ? "Mở Camera quét QR" : captureMode === "PHOTO" ? "Mở Camera chụp ảnh xe" : policy.qr ? "Mở Camera quét QR / Đọc biển số" : "Mở Camera đọc biển số"} enableQrScan={policy.qr && captureMode !== "PHOTO"} enablePlateOcr={policy.ocr && focusedEvidence.authorized} rejectQrEvidence={captureMode !== "QR"} compact
      requestPlateOcr={(image, signal) => requestPlateOcrLive({ lotId: selectedLotId, operatorId: gateActorId, role }, image, signal)}
      onQrDetected={handleCameraQrScanned}
      analysisContextKey={`${scannerScopeKey}|${focusedLane.state.analysisRevision}`}
      onPlateDetected={(detectedPlate) => {
        if (!canUseScanner() || !focusedEvidence.authorized || !focusedLane.canUseAnalysis(focusedLane.analysisTicket)) return;
        if (direction === "ENTRY") {
          entryLane.patchForm({ plate: detectedPlate });
          entryLane.setFeedback({ tone: "info", text: "Đã dùng gợi ý OCR. Hãy kiểm tra biển số và xác nhận ảnh riêng." });
        } else {
          if (!selectedExitSession || normalizeEvidencePlate(detectedPlate) !== normalizeEvidencePlate(selectedExitSession.plate)) {
            exitLane.setFeedback({ tone: "warning", text: "Gợi ý OCR khác phiên đang chọn. Hãy kiểm tra và chọn phiên phù hợp; ảnh chưa được chuyển sang phiên khác." }); return;
          }
          exitLane.patchForm({ plate: detectedPlate });
          exitLane.setFeedback({ tone: "info", text: "Đã dùng gợi ý OCR cho phiên đang chọn. Hãy kiểm tra biển số và xác nhận ảnh riêng." });
        }
      }}
      onSnapshotDiscard={() => { if (captureMode !== "QR" && canUseScanner()) focusedEvidence.discardDraft(); }}
      onSnapshot={(dataUrl) => { if (captureMode !== "QR" && policy.photo && focusedEvidence.authorized && canUseScanner()) void focusedEvidence.capture(dataUrl); }}
    /></div>
  );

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
              {currentLot.name} • {workspace ? `Chế độ ${workspace.operatingMode === "MANUAL" ? "Thủ công" : workspace.operatingMode === "SEMI_AUTOMATED" ? "Bán tự động" : "Tự động"}` : "Chưa xác nhận cấu hình vận hành"} • Đồng bộ màn hình cổng G02
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lots.length > 1 ? (
            <label className="flex items-center gap-2 text-xs">
              <span className="sr-only">Chọn bãi xe trực cổng</span>
              <select
                value={selectedLotId}
                disabled={anyBusy}
                onChange={(e) => {entryLane.invalidateCamera();exitLane.invalidateCamera();setSelectedLotId(e.target.value);}}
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
      <main className="mx-auto flex w-full max-w-[1440px] min-w-0 flex-col gap-5 p-3 sm:p-6">
        <section className="flex min-w-0 flex-col gap-3 rounded-2xl border border-border-default bg-surface p-4">
          <h2 className="font-title text-section-title text-primary-navy">Điều khiển hai làn cổng trực tiếp</h2>
          {!policy.confirmed ? <AlertBanner tone="warning">Chưa xác nhận cấu hình và quyền vận hành của bãi. Không bật camera hoặc mô phỏng thiết bị; luồng xử lý xe đang gửi vẫn đối chiếu với máy chủ.
            {!offlineMode && <button type="button" className="ml-2 min-h-11 underline" onClick={() => setWorkspaceRetry(n => n + 1)}>Tải lại cấu hình</button>}</AlertBanner> :
            <p className="text-sm text-text-secondary">Cấu hình đã xác nhận • {policy.qr ? "Quét QR" : "Nhập mã trực tiếp"} • {policy.photo ? "Có chức năng ảnh bằng chứng (không bắt buộc theo hợp đồng hiện tại)" : "Không bật chức năng chụp ảnh"} • {policy.barrierSimulation ? "Hiển thị mô phỏng barrier (không xác nhận thiết bị thật)" : "Không bật mô phỏng barrier"} <button type="button" className="ml-2 min-h-11 underline" onClick={() => setWorkspaceRetry(n => n + 1)}>Tải lại cấu hình</button></p>}
          <PartnerLaneFocus cameraAvailable={Boolean(captureMode)} activeDirection={direction} onSelectEntry={() => focusLane("ENTRY")} onSelectExit={() => focusLane("EXIT")} />
        </section>

        <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
          <section data-gate-lane="ENTRY" aria-label="Làn vào" aria-busy={entryBusy}
            className={`min-w-0 flex-col gap-4 rounded-2xl border border-border-default bg-surface p-4 ${direction === "ENTRY" ? "flex" : "hidden lg:flex"}`}>
            <h2 className="font-title text-lg font-bold text-primary-navy">Làn vào • Cấp vé QR</h2>
            {walkInEntryUiEnabled && <Link href="/gate/walk-in-entry" className="min-h-11 rounded-lg border border-border-strong px-3 py-2 text-center font-semibold text-action-blue">Vào bãi bằng QR Go và ảnh xác minh →</Link>}
            {entryBusy && <StatusBadge tone="warning">Làn vào đang ghi nhận</StatusBadge>}
            {entryLane.state.feedback && <AlertBanner tone={entryLane.state.feedback.tone}>{entryLane.state.feedback.text}</AlertBanner>}
            {entryPriorRequestPending && <AlertBanner tone="warning">Xe này vẫn đang chờ kết quả thao tác trước. Chưa gửi lại yêu cầu.</AlertBanner>}
            {direction === "ENTRY" ? <div data-camera-owner="ENTRY">{scanner}</div> : <p className="text-xs text-text-secondary">Làn vào giữ nguyên dữ liệu và ảnh tạm khi chuyển làn.</p>}
            {policy.photo && <GateEvidenceDraftPanel flow={entryEvidence} busy={entryBusy || !entryReady}/>}
            {offlineMode && <AlertBanner tone={entryReady ? "info" : "warning"}>{entryReady ? "Chỉ ghi tạm trong phiên theo quyền đã xác nhận của bãi này. Chưa xác nhận xe vào, không cấp vé hoặc mở thanh chắn. Không tự đồng bộ; tải lại có thể mất dữ liệu tạm." : "Không có quyền ghi nhận xe vào đã xác nhận cho bãi này. Kết nối lại để kiểm tra; không lưu tạm."}</AlertBanner>}
            {!offlineMode && !entryReady && <AlertBanner tone="warning">{!policy.confirmed ? "Chờ xác nhận cấu hình trước khi ghi nhận xe mới." : !policy.manualEntry ? "Bãi chưa cấp quyền ghi nhận xe vào thủ công." : loadState.lots === "loading" ? "Đang tải lại dữ liệu bãi. Chờ máy chủ xác nhận trước khi ghi nhận xe mới." : "Dữ liệu bãi chưa sẵn sàng. Kiểm tra lại trước khi ghi nhận xe mới."}</AlertBanner>}
            <GateEvidenceUploadStatus flow={entryEvidence} onView={session => openEvidence("ENTRY",session)}/>
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Biển số xe vào *</span>
                  <input
                    type="text"
                    value={entryPlate}
                    disabled={entryBusy}
                    onChange={(e) => entryLane.patchForm({ plate: e.target.value })}
                    placeholder="VD: 29B1-678.90"
                    className="min-h-[44px] rounded-lg border border-border-strong px-3 font-mono uppercase"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-semibold">Loại phương tiện</span>
                  <select
                    value={vehicleType}
                    disabled={entryBusy}
                    onChange={(e) => entryLane.patchForm({ vehicleType: e.target.value })}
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
                disabled={entryBusy || !entryReady || entryPriorRequestPending}
                onClick={() => void handleConfirmEntryLive()}
                className="min-h-[50px] rounded-xl bg-action-blue px-4 text-sm font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
              >
                {entryBusy ? "Đang ghi nhận..." : offlineMode ? "Lưu tạm xe vào (chưa xác nhận)" : "Ghi nhận Xe Vào Bãi & Cấp Mã QR Vé Lượt"}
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
                  <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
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
                    <div className="mt-1 rounded bg-white px-2.5 py-1.5 break-all font-mono text-sm font-bold text-action-blue ring-1 ring-border-default">
                      {issuedTicket.ticketQrCode}
                    </div>
                    <p className="text-[11px] text-text-secondary">
                      Khách có thể lưu mã vé lượt để xuất trình khi chọn đúng phiên ở làn ra.
                    </p>
                  </div>
                </div>
              ) : null}
            </div>

            {policy.barrierSimulation && <PartnerLaneBarrier barrierState={entryLane.state.barrier} autoBarrierEnabled={entryAutoBarrier} busy={entryBusy}
              onToggleAuto={() => setEntryAutoBarrier(prev => !prev)} onToggleBarrier={() => entryLane.setBarrier(entryLane.state.barrier === "OPEN" ? "CLOSED" : "OPEN")} />}
          </section>

          <section data-gate-lane="EXIT" aria-label="Làn ra" aria-busy={exitBusy}
            className={`min-w-0 flex-col gap-4 rounded-2xl border border-border-default bg-surface p-4 ${direction === "EXIT" ? "flex" : "hidden lg:flex"}`}>
            <h2 className="font-title text-lg font-bold text-primary-navy">Làn ra • Đối chiếu hai yếu tố</h2>
            {exitBusy && <StatusBadge tone="warning">Làn ra đang xử lý</StatusBadge>}
            {exitLane.state.feedback && <AlertBanner tone={exitLane.state.feedback.tone}>{exitLane.state.feedback.text}</AlertBanner>}
            {exitPriorRequestPending && <AlertBanner tone="warning">Phiên này vẫn đang chờ kết quả thao tác trước. Chưa gửi lại yêu cầu.</AlertBanner>}
            {direction === "EXIT" ? <div data-camera-owner="EXIT">{scanner}</div> : <p className="text-xs text-text-secondary">Làn ra giữ nguyên dữ liệu và ảnh tạm khi chuyển làn.</p>}
            {policy.photo && <GateEvidenceDraftPanel flow={exitEvidence} busy={exitBusy || !selectedSettleReady}/>}
            <GateEvidenceUploadStatus flow={exitEvidence} onView={session => openEvidence("EXIT",session)}/>
            <div className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Phiên xe đang trong bãi cần cho ra</span>
                <select
                  value={selectedExitSession?.id ?? ""}
                  disabled={exitBusy || !sessionsConfirmed}
                  onChange={(e) => selectExitById(e.target.value)}
                  className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 font-mono text-sm"
                >
                  {activeSessions.length === 0 ? (
                    <option value="">{!sessionsConfirmed ? "Chưa xác nhận danh sách xe" : sessions.length >= 80 ? "Không có xe phù hợp trong các phiên đã tải" : "Không có xe nào đang trong bãi"}</option>
                  ) : (
                    <>
                      <option value="">Chọn phiên xe cần xử lý</option>
                      {activeSessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.plate} • {s.customer} • {formatPartnerFee(s)} ({s.pricingStatus === "PENDING_CALCULATION" ? "Chờ tính phí" : s.state === "PAID_PENDING_EXIT" ? "Đã thu phí" : "Đang gửi"})
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </label>

              {!sessionsConfirmed ? <AlertBanner tone="warning">
                {loadState.sessions === "forbidden" ? "Bạn không có quyền xem danh sách xe." : "Chưa xác nhận dữ liệu phiên xe. Không thể xử lý ra cổng."}
                {loadState.sessions !== "loading" && !offlineMode ? <button type="button" onClick={() => void reloadSessions()} className="ml-2 min-h-11 font-semibold underline">Tải lại danh sách xe</button> : null}
              </AlertBanner> : sessions.length >= 80 ? <p className="text-xs text-warning-text">Chỉ hiển thị các phiên đã tải (tối đa 80 phiên gần đây).</p> : null}
              {sessionsConfirmed && !selectedExitSession && activeSessions.length > 0 && <AlertBanner tone="info">Chọn đúng phiên xe trước khi quét QR hoặc đối chiếu biển số.</AlertBanner>}
              {pricingPending && <AlertBanner tone="warning">{pendingPricingMessage} <button type="button" disabled={exitBusy} onClick={() => void reloadSessions()} className="ml-2 min-h-11 underline">Tải lại phí</button></AlertBanner>}
              {walkInEntryUiEnabled && pricingPending && selectedActionable && selectedExitSession?.walkInPricing === true &&
                (selectedExitSession.state === "ACTIVE" || selectedExitSession.state === "AWAITING_PAYMENT") &&
                backendConnected && !offlineMode && !exitBusy && gateActorGranted && currentLot.id === selectedLotId && loadState.lots === "ready" &&
                <WalkInBaseEstimatePanel key={JSON.stringify([ownerScope,gateWorkspaceRevision,selectedExitSession.id])}
                  read={()=>readWalkInBaseEstimate({lotId:selectedLotId,operatorId:gateActorId,role},selectedExitSession.id)}/>}
              {selectedSettleReady && selectedExitSession?.fee === 0 && <AlertBanner tone="info">Phí đã xác nhận: 0 ₫, không phát sinh khoản thu. Vẫn phải đối chiếu biển số và mã vé trước khi xác nhận xe ra.</AlertBanner>}
              {selectedExitSession?.theftLocked ? (
                <AlertBanner tone="error" title="CẢNH BÁO AN NINH: XE ĐANG BẬT KHÓA CHỐNG TRỘM">
                  Phương tiện <strong>{selectedExitSession.plate}</strong> đang bật chế độ Khóa chống trộm từ ứng dụng SmartPark Go. Không được xác nhận cho xe ra khi khóa chống trộm còn hiệu lực.
                </AlertBanner>
              ) : null}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold">1. Biển số đối chiếu tại cổng ra *</span>
                  <input
                    type="text"
                    value={sessionsConfirmed ? exitPlate : ""}
                    disabled={exitBusy || !selectedSettleReady}
                    onChange={(e) => exitLane.patchForm({ plate: e.target.value })}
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
                    disabled={exitBusy || !selectedSettleReady || manualOverride || Boolean(selectedExitSession?.exitQrVerified)}
                    value={!sessionsConfirmed ? "" : selectedExitSession?.exitQrVerified ? "ĐÃ XÁC THỰC QR ✓" : exitQrToken}
                    onChange={(e) => exitLane.patchForm({ qrToken: e.target.value })}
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
                    disabled={exitBusy || !selectedSettleReady}
                    onChange={(e) => exitLane.patchForm({ manualOverride: e.target.checked })}
                    className="h-4 w-4 rounded border-border-strong"
                  />
                  <span>Ngoại lệ khẩn cấp (mất điện thoại / mất vé giấy — bắt buộc ghi lý do kiểm toán)</span>
                </label>
                {manualOverride ? (
                  <input
                    type="text"
                    value={overrideReason}
                    disabled={exitBusy || !selectedSettleReady}
                    onChange={(e) => exitLane.patchForm({ overrideReason: e.target.value })}
                    placeholder="Nhập lý do ngoại lệ >= 10 ký tự (VD: Đã kiểm tra CCCD và đăng ký xe gốc)"
                    className="mt-2 min-h-[40px] w-full rounded-lg border border-warning bg-warning-bg/25 px-3 text-xs"
                  />
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={exitBusy || exitPriorRequestPending || !sessionsConfirmed || !selectedExitSession || !canSettleSession(selectedExitSession.id) || selectedExitSession.state === "PAID_PENDING_EXIT"}
                  onClick={() => void handleExitStep1PayLive()}
                  className="min-h-[48px] rounded-xl bg-brand-yellow px-4 text-sm font-semibold text-on-brand-yellow disabled:opacity-50"
                >
                  {selectedSettleReady && selectedExitSession?.fee === 0 ? "Bước 1: Xác thực (không thu phí)" : "Bước 1: Xác thực 2 yếu tố & Thu phí"}
                </button>
                <button
                  type="button"
                  disabled={exitBusy || exitPriorRequestPending || !sessionsConfirmed || !selectedExitSession || !canSettleSession(selectedExitSession.id)}
                  onClick={() => void handleExitStep2ConfirmLive()}
                  className="min-h-[48px] rounded-xl bg-action-blue px-4 text-sm font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
                >
                  Bước 2: Xác nhận xe đã qua cổng
                </button>
              </div>
            </div>

            {policy.barrierSimulation && <PartnerLaneBarrier barrierState={pricingPending ? selectedExitSession?.theftLocked ? "LOCKED_ALERT" : "CLOSED" : exitLane.state.barrier} autoBarrierEnabled={exitAutoBarrier} busy={exitBusy || pricingPending}
              onToggleAuto={() => { if (!pricingPending) setExitAutoBarrier(prev => !prev); }} onToggleBarrier={() => { if (!pricingPending) exitLane.setBarrier(exitLane.state.barrier === "OPEN" ? "CLOSED" : "OPEN"); }} />}
          </section>
        </div>
        {entryEvidence.authorized && viewer?.epoch === entryLane.state.ownerEpoch && <SessionEvidenceDialog
          key={`${ownerScope}|${viewer.id}`} session={viewer} scope={{lotId:selectedLotId,operatorId:currentUser?.userId??""}} onClose={()=>setViewer(null)}/>}

        <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border-default bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-title text-section-title text-primary-navy">Sức chứa &amp; nhật ký cổng</h2>
            <div className="flex flex-wrap items-center gap-2">
              {offlineQueueCount > 0 && <StatusBadge tone="warning">Lượt đã ghi tạm trong phiên: {offlineQueueCount}</StatusBadge>}
              <StatusBadge tone={offlineMode || !backendConnected ? "warning" : "success"}>{offlineMode ? "Ngoại tuyến" : backendConnected ? "Trực tuyến" : "Chưa kết nối"}</StatusBadge>
              <button type="button" disabled={anyBusy} onClick={() => {
                if (entryLane.isBusy() || exitLane.isBusy()) return;
                const next = !offlineMode;
                setOfflineMode(next);
              }} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-strong px-3 text-xs font-semibold disabled:opacity-50">
                {offlineMode ? <Wifi className="h-3.5 w-3.5" aria-hidden="true"/> : <WifiOff className="h-3.5 w-3.5" aria-hidden="true"/>}
                {offlineMode ? "Kết nối lại mạng" : "Chế độ ngoại tuyến"}
              </button>
            </div>
          </div>
          {offlineQueueCount > 0 && <AlertBanner tone="warning">Ghi tạm trong phiên, chưa đồng bộ tự động; tải lại có thể mất dữ liệu tạm. Kiểm tra phiên xe trên máy chủ trước khi ghi nhận lại.</AlertBanner>}
          <p className="text-xs text-text-secondary">Màn hình Cổng hiển thị sự kiện gần nhất và tên làn. Điều khiển hai làn tại trang này; máy chủ xác nhận trạng thái phiên và sức chứa.</p>
          <div className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface-bg p-4">
            {!capacityConfirmed && <AlertBanner tone="warning">Dữ liệu sức chứa chưa được máy chủ xác nhận hiện tại; không coi số liệu tạm bên dưới là suất còn trống thật.</AlertBanner>}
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
