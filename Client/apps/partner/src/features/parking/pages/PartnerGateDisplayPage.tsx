"use client";

// SRS Traceability: G02 (Public Driver-facing Gate Display — Realtime Sync from G01 + FR-M4-09 privacy-safe, no PII)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, PhoneCall, Radio, ShieldCheck } from "lucide-react";
import { computeAvailableCapacity, formatVnd } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";
import {
  subscribeGateLiveEvents, GATE_DRIVER_EVENT_MS,
  type GateLiveScope,
} from "@/features/parking/api/gate-live-channel";
import { parseDisplayEvent, redactExpired, type DisplayEvent } from "../types/gate-display-event";

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

// The existing channel carries the last local simulator event, not physical telemetry.
const SIMULATION_SIGNAL_MS = 4000;
// GATE_DRIVER_EVENT_MS is only the local presentation window, not ticket validity.
const statusCopy = {
  IDLE: { badge: "CHỜ SỰ KIỆN TỪ TRẠM CỔNG", title: "Chào mừng đến với SmartPark", instruction: "Vui lòng làm theo hướng dẫn của nhân viên trực cổng." },
  ENTRY_WELCOME: { badge: "ĐÃ GHI NHẬN LƯỢT XE VÀO", title: "Phiên gửi xe đã được ghi nhận", instruction: "Lưu mã vé lượt nếu có. Nhân viên trực cổng xác nhận việc di chuyển." },
  AWAITING_PAYMENT: { badge: "CHỜ XÁC THỰC VÀ THANH TOÁN", title: "Chờ xử lý phiên xe", instruction: "Đối chiếu biển số, mã vé và thanh toán theo hướng dẫn của nhân viên." },
  PAID_OPEN_BARRIER: { badge: "ĐÃ XÁC NHẬN THANH TOÁN", title: "Thanh toán phiên xe đã được xác nhận", instruction: "Nhân viên trực cổng xác nhận xe ra. Màn hình này không xác nhận thanh chắn thật." },
  EXITED_GOODBYE: { badge: "ĐÃ GHI NHẬN XE RA", title: "Phiên gửi xe đã hoàn tất", instruction: "Cảm ơn quý khách đã sử dụng SmartPark." },
  ALERT_BLOCKED: { badge: "CẦN NHÂN VIÊN HỖ TRỢ", title: "Cần kiểm tra lại phiên xe", instruction: "Chưa xác nhận xe qua cổng. Vui lòng liên hệ nhân viên." },
} as const;

export default function GateDisplayPage() {
  const { currentLot, selectedLotId, currentUser, lots, backendConnected, offlineMode, offlineQueueCount, loadState } = usePartner();
  // Only grants and lots confirmed for this authenticated receiver are requested.
  // Do not bind the display to its selected lot: an authorized B-tagged event can
  // remain the latest event even while this tab's lot selector is A.
  const actorId = currentUser?.userId ?? "";
  const scopes: GateLiveScope[] = actorId && backendConnected && !offlineMode && loadState.lots === "ready"
    ? (currentUser?.grants ?? []).flatMap(grant => grant.lotId && lots.some(lot => lot.id === grant.lotId) &&
        (grant.role === "OWNER" || grant.role === "MANAGER" || grant.role === "GUARD")
      ? [{ actorId, actorRole: grant.role, lotId: grant.lotId }] : [])
    : [];
  const receiverKey = JSON.stringify(scopes.sort((a,b) => `${a.lotId}:${a.actorRole}`.localeCompare(`${b.lotId}:${b.actorRole}`)));
  const [record, setRecord] = useState<{ receiverKey: string; event: DisplayEvent } | null>(null);
  const liveEvent = record?.receiverKey === receiverKey ? record.event : null;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    setRecord(null);
    setNow(Date.now());
    // Even an empty scope opens/closes the helper to remove any legacy raw storage.
    const unsubscribe = subscribeGateLiveEvents(JSON.parse(receiverKey) as GateLiveScope[], raw => {
      if (!active) return;
      const receivedAt = Date.now();
      const event = parseDisplayEvent(raw, receivedAt);
      if (!event || receivedAt - event.timestamp >= GATE_DRIVER_EVENT_MS) return;
      setRecord(previous => previous?.receiverKey === receiverKey && previous.event.timestamp >= event.timestamp
        ? previous : { receiverKey, event });
      setNow(receivedAt);
    }, clear => {
      if (!active) return;
      setRecord(previous => {
        if (previous?.receiverKey !== receiverKey || previous.event.publisherId !== clear.publisherId) return previous;
        if (clear.reason === "scope-ended") return null;
        return previous.event.updatedAt === clear.updatedAt ? { receiverKey, event: redactExpired(previous.event) } : previous;
      });
      setNow(Date.now());
    });
    return () => { active = false; unsubscribe(); };
  }, [receiverKey]);
  useEffect(() => {
    if (!liveEvent || liveEvent.expired) return;
    const refresh = () => {
      const time = Date.now();
      setNow(time);
      if (time - liveEvent.timestamp >= GATE_DRIVER_EVENT_MS) {
        setRecord(previous => previous?.receiverKey === receiverKey && previous.event.timestamp === liveEvent.timestamp &&
          previous.event.publisherId === liveEvent.publisherId ? { receiverKey, event: redactExpired(previous.event) } : previous);
      }
    };
    const deadlines = [SIMULATION_SIGNAL_MS, GATE_DRIVER_EVENT_MS]
      .map(ms => liveEvent.timestamp + ms - Date.now()).filter(ms => ms > 0);
    const timers = deadlines.map(ms => window.setTimeout(refresh, ms + 1));
    document.addEventListener("visibilitychange", refresh);
    return () => { timers.forEach(timer => window.clearTimeout(timer)); document.removeEventListener("visibilitychange", refresh); };
  }, [liveEvent, receiverKey]);

  const age = liveEvent ? Math.max(0, now - liveEvent.timestamp) : Infinity;
  const recent = Boolean(liveEvent && !liveEvent.expired && age < GATE_DRIVER_EVENT_MS);
  const signalRecent = Boolean(liveEvent && !liveEvent.expired && age < SIMULATION_SIGNAL_MS);
  const status = recent && liveEvent ? liveEvent.status : "IDLE";
  const zeroDue = recent && liveEvent?.fee === 0 && (status === "AWAITING_PAYMENT" || status === "PAID_OPEN_BARRIER");
  const copy = zeroDue ? (status === "PAID_OPEN_BARRIER"
    ? { badge: "ĐÃ XÁC NHẬN — KHÔNG PHÁT SINH KHOẢN THU", title: "Đã đối chiếu phiên xe", instruction: "Phí đã xác nhận 0 ₫. Nhân viên trực cổng xác nhận việc xe ra." }
    : { badge: "PHÍ 0 ₫ — KHÔNG PHÁT SINH KHOẢN THU", title: "Chờ đối chiếu phiên xe", instruction: "Phí đã xác nhận 0 ₫. Không quét mã thanh toán; vui lòng để nhân viên đối chiếu phiên xe." })
    : statusCopy[status];
  const stale = Boolean(liveEvent && !recent);
  const plate = recent ? liveEvent?.plate || "—" : "—";
  const entryTime = recent ? liveEvent?.entryTime || "—" : "—";
  const fee = recent && liveEvent && liveEvent.fee !== null && (status === "AWAITING_PAYMENT" || status === "PAID_OPEN_BARRIER") ? formatVnd(liveEvent.fee) : "—";
  const sessionCode = recent ? liveEvent?.sessionCode || "—" : "—";
  const headline = stale ? "Sự kiện trước không còn mới" : copy.title;
  const instruction = stale ? "Chờ sự kiện mới từ trạm cổng; không sử dụng mã hoặc hướng dẫn của phiên trước." : copy.instruction;
  const qrPayload = recent && (status === "ENTRY_WELCOME" || (status === "AWAITING_PAYMENT" && typeof liveEvent?.fee === "number" && liveEvent.fee > 0)) ? liveEvent?.qrPayload : undefined;
  const simulatedPaymentQr = Boolean(qrPayload && status === "AWAITING_PAYMENT");
  const qrCaption = simulatedPaymentQr ? `QR mô phỏng thanh toán • ${fee}` : qrPayload ? liveEvent?.qrCaption : undefined;
  const simulatedOpen = signalRecent && liveEvent?.barrierOpen === true &&
    (status === "ENTRY_WELCOME" || status === "PAID_OPEN_BARRIER");
  const barrierLabel = simulatedOpen ? "MÔ PHỎNG BÁO MỞ" :
    signalRecent && liveEvent?.barrierOpen === false ? "KHÔNG CÓ TÍN HIỆU MỞ" : "CHƯA XÁC NHẬN HIỆN TẠI";
  const capacityConfirmed = backendConnected && !offlineMode && offlineQueueCount === 0 && loadState.lots === "ready" &&
    Boolean(selectedLotId) && currentLot.id === selectedLotId && (!liveEvent || liveEvent.lotId === currentLot.id);
  const capacityLabel = capacityConfirmed ? `${computeAvailableCapacity(currentLot)}/${currentLot.capacity} chỗ trống` : "Chưa xác nhận sức chứa bãi hiển thị";
  const badgeMeta = {
    label: stale ? "SỰ KIỆN TRƯỚC — CHỜ CẬP NHẬT" : copy.badge,
    cls: status === "ALERT_BLOCKED" ? "bg-error-bg text-on-error-bg border-error/40" :
      status === "AWAITING_PAYMENT" || stale ? "bg-warning-bg text-on-warning-bg border-warning/40" :
      status === "IDLE" ? "bg-action-tint text-on-action-tint border-action-blue/30" : "bg-success-bg text-on-success-bg border-success/40",
  };

  return (
    <div className="flex min-h-screen flex-col bg-primary-navy text-on-primary-navy">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/smartpark-logo.png"
            alt="SmartPark"
            className="h-11 w-11 shrink-0 rounded-xl bg-white p-1 object-contain"
          />
          <div className="min-w-0 break-words">
            <h1 className="font-title text-xl font-bold tracking-tight">Màn hình Hiển thị tại Cổng (Kiosk G02)</h1>
            <p className="text-sm text-white/80">
              {liveEvent?.lotName || currentLot.name} • {liveEvent?.lane || "Chưa có làn từ trạm"} •{" "}
              <strong className="font-mono text-brand-yellow">{capacityLabel}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/40">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{liveEvent ? "Sự kiện gần nhất từ Trạm Cổng" : "Chưa nhận sự kiện từ Trạm Cổng"}</span>
          </span>
          <Link
            href="/gate/simulator"
            className="inline-flex min-h-[40px] items-center rounded-lg border border-white/30 px-3.5 text-xs font-semibold text-white hover:bg-white/10"
          >
            Về Trạm Điều Khiển Cổng
          </Link>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-6 p-3 sm:p-6 lg:grid-cols-2">
        <section className="flex min-w-0 flex-col gap-5 rounded-3xl bg-surface p-4 sm:p-8 text-text-main shadow-xl">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-text-secondary">
              Thông tin phương tiện tại làn
            </span>
            <span className="font-mono text-xs font-semibold text-text-secondary">
              PHIÊN #{sessionCode}
            </span>
          </div>

          <div className="rounded-2xl border-2 border-primary-navy/15 bg-surface-bg px-6 py-5 text-center">
            <div className="text-xs font-semibold text-text-secondary">Biển số nhận diện</div>
            <div className="mt-1 break-all font-mono text-3xl font-extrabold tracking-wide text-primary-navy sm:text-5xl">
              {plate}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 rounded-2xl sm:grid-cols-2 bg-surface-bg p-5 text-sm">
            <div>
              <div className="text-xs text-text-secondary">Giờ vào cổng</div>
              <div className="mt-1 font-mono text-lg font-bold text-primary-navy">{entryTime}</div>
            </div>
            <div>
              <div className="text-xs text-text-secondary">Tín hiệu barrier mô phỏng</div>
              <div role="status" className={`mt-1 break-words font-mono text-base font-bold ${simulatedOpen ? "text-success" : "text-primary-navy"}`}>{barrierLabel}</div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-primary-navy px-6 py-5 text-on-primary-navy">
            <span className="text-sm font-semibold text-white/80">Phí gửi xe</span>
            <span className="font-mono text-3xl font-extrabold tabular-nums text-brand-yellow">
              {fee}
            </span>
          </div>
        </section>

        <section className="flex min-w-0 flex-col items-center gap-5 rounded-3xl bg-surface p-4 sm:p-8 text-center text-text-main shadow-xl">
          <span className={`inline-flex max-w-full items-center gap-2 rounded-full border px-4 py-2 text-sm font-bold ${badgeMeta.cls}`}>
            {status === "ALERT_BLOCKED" ? (
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span className="break-words">{badgeMeta.label}</span>
          </span>

          <h2 className="font-title text-2xl font-bold text-primary-navy">{headline}</h2>
          <p className="max-w-md text-body-md text-text-secondary">{instruction}</p>

          {qrPayload ? (
            <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-action-blue bg-surface-bg p-5">
              <div className="flex h-44 w-44 items-center justify-center rounded-xl border border-border-default bg-white p-2">
                <RealQrCode value={qrPayload} size={160} alt={qrCaption || "Mã QR tại cổng"} />
              </div>
              <div className="break-all font-mono text-xs font-bold text-primary-navy">
                {qrCaption || qrPayload}
              </div>
              {simulatedPaymentQr && <p className="text-xs font-semibold text-text-secondary">Mã mô phỏng, không dùng để chuyển tiền thật.</p>}
            </div>
          ) : (
            <div className="flex w-full max-w-sm items-center justify-center gap-2 rounded-2xl bg-surface-bg p-5 text-sm font-semibold text-primary-navy">
              <ShieldCheck className={`h-5 w-5 ${status === "ALERT_BLOCKED" ? "text-error" : "text-success"}`} aria-hidden="true" />
              <span>
                {status === "ALERT_BLOCKED"
                  ? "Vui lòng chờ nhân viên kiểm tra phiên xe."
                  : "Màn hình chỉ hiển thị sự kiện, không xác nhận thiết bị hoặc cho phép xe di chuyển."}
              </span>
            </div>
          )}
        </section>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 px-6 py-3 text-xs text-white/75">
        <div className="flex items-center gap-2">
          <PhoneCall className="h-4 w-4 text-brand-yellow" aria-hidden="true" />
          <span>Hỗ trợ bãi xe 24/7: 1900 6868</span>
        </div>
        <span>Màn hình sự kiện gần nhất tại làn (FR-M4-09). Không phải tín hiệu điều khiển thiết bị thật.</span>
      </footer>
    </div>
  );
}
