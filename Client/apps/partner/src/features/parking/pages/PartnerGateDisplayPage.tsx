"use client";

// SRS Traceability: G02 (Public Driver-facing Gate Display — Realtime Sync from G01 + FR-M4-09 privacy-safe, no PII)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, PhoneCall, Radio, ShieldCheck } from "lucide-react";
import { computeAvailableCapacity, formatVnd } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";
import { isPartnerSessionClosed } from "../types/session-state";
import {
  readLastGateLiveEvent,
  subscribeGateLiveEvents,
  type GateLiveEvent,
} from "@/features/parking/api/gate-live-channel";

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

export default function GateDisplayPage() {
  const { currentLot, sessions, sessionsConfirmed } = usePartner();
  const [liveEvent, setLiveEvent] = useState<GateLiveEvent | null>(null);

  useEffect(() => {
    const initial = readLastGateLiveEvent();
    if (initial) setLiveEvent(initial);
    return subscribeGateLiveEvents((ev) => {
      setLiveEvent(ev);
    });
  }, []);

  const fallbackSession = sessionsConfirmed ? sessions.find((s) => !isPartnerSessionClosed(s.state)) ?? null : null;
  const available = computeAvailableCapacity(currentLot);

  const status = liveEvent?.status ?? (fallbackSession ? "AWAITING_PAYMENT" : "IDLE");
  const plate = liveEvent?.plate ?? fallbackSession?.plate ?? "CHỜ XE VÀO LÀN";
  const entryTime = liveEvent?.entryTime ?? fallbackSession?.entryTime ?? "—";
  const fee = liveEvent?.fee ?? fallbackSession?.fee ?? 0;
  const sessionCode =
    liveEvent?.sessionCode ?? (fallbackSession ? fallbackSession.id.slice(0, 8).toUpperCase() : "SẴN SÀNG");
  const headline =
    liveEvent?.headline ??
    (fallbackSession ? "Xe đang chờ xử lý tại làn cổng" : "Chào mừng đến với SmartPark");
  const instruction =
    liveEvent?.instruction ??
    "Đưa mã SmartPass QR hoặc vé lượt vào trước máy quét tại làn cổng để hệ thống tự động xử lý.";
  const qrPayload = liveEvent?.qrPayload;
  const qrCaption = liveEvent?.qrCaption;
  const barrierOpen = liveEvent?.barrierOpen ?? false;

  const badgeMeta =
    status === "ALERT_BLOCKED"
      ? { label: "CẦN HỖ TRỢ — BARRIER ĐANG KHÓA", cls: "bg-error-bg text-on-error-bg border-error/40" }
      : status === "PAID_OPEN_BARRIER" || status === "ENTRY_WELCOME"
        ? { label: "BARRIER ĐANG MỞ — MỜI XE DI CHUYỂN", cls: "bg-success-bg text-on-success-bg border-success/40" }
        : status === "EXITED_GOODBYE"
          ? { label: "HOÀN TẤT — THƯỢNG LỘ BÌNH AN", cls: "bg-success-bg text-on-success-bg border-success/40" }
          : status === "AWAITING_PAYMENT"
            ? { label: "CHỜ XÁC THỰC & THANH TOÁN", cls: "bg-warning-bg text-on-warning-bg border-warning/40" }
            : { label: "LÀN CỔNG SẴN SÀNG ĐÓN XE", cls: "bg-action-tint text-on-action-tint border-action-blue/30" };

  return (
    <div className="flex min-h-screen flex-col bg-primary-navy text-on-primary-navy">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/15 px-6 py-4">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/smartpark-logo.png"
            alt="SmartPark"
            className="h-11 w-11 rounded-xl bg-white p-1 object-contain"
          />
          <div>
            <h1 className="font-title text-xl font-bold tracking-tight">Màn hình Hiển thị tại Cổng (Kiosk G02)</h1>
            <p className="text-sm text-white/80">
              {liveEvent?.lotName || currentLot.name} • {liveEvent?.lane || "LÀN CỔNG 01"} • Còn trống{" "}
              <strong className="font-mono text-brand-yellow">
                {available}/{currentLot.capacity}
              </strong>{" "}
              chỗ
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/40">
            <Radio className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
            <span>Đồng bộ trực tiếp từ Trạm Cổng</span>
          </span>
          <Link
            href="/gate/simulator"
            className="inline-flex min-h-[40px] items-center rounded-lg border border-white/30 px-3.5 text-xs font-semibold text-white hover:bg-white/10"
          >
            Về Trạm Điều Khiển Cổng
          </Link>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 items-center gap-6 p-6 lg:grid-cols-2">
        <section className="flex flex-col gap-5 rounded-3xl bg-surface p-8 text-text-main shadow-xl">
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
            <div className="mt-1 font-mono text-4xl font-extrabold tracking-widest text-primary-navy sm:text-5xl">
              {plate}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 rounded-2xl bg-surface-bg p-5 text-sm">
            <div>
              <div className="text-xs text-text-secondary">Giờ vào cổng</div>
              <div className="mt-1 font-mono text-lg font-bold text-primary-navy">{entryTime}</div>
            </div>
            <div>
              <div className="text-xs text-text-secondary">Trạng thái Barrier</div>
              <div
                className={`mt-1 font-mono text-lg font-bold ${
                  status === "ALERT_BLOCKED"
                    ? "text-error"
                    : barrierOpen
                      ? "text-success"
                      : "text-primary-navy"
                }`}
              >
                {status === "ALERT_BLOCKED" ? "KHÓA CẢNH BÁO" : barrierOpen ? "ĐANG MỞ" : "ĐANG ĐÓNG"}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-2xl bg-primary-navy px-6 py-5 text-on-primary-navy">
            <span className="text-sm font-semibold text-white/80">Phí gửi xe</span>
            <span className="font-mono text-3xl font-extrabold tabular-nums text-brand-yellow">
              {formatVnd(fee)}
            </span>
          </div>
        </section>

        <section className="flex flex-col items-center gap-5 rounded-3xl bg-surface p-8 text-center text-text-main shadow-xl">
          <span className={`inline-flex items-center gap-2 rounded-full border px-5 py-2 text-sm font-bold ${badgeMeta.cls}`}>
            {status === "ALERT_BLOCKED" ? (
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{badgeMeta.label}</span>
          </span>

          <h2 className="font-title text-2xl font-bold text-primary-navy">{headline}</h2>
          <p className="max-w-md text-body-md text-text-secondary">{instruction}</p>

          {qrPayload ? (
            <div className="flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-action-blue bg-surface-bg p-5">
              <div className="flex h-44 w-44 items-center justify-center rounded-xl border border-border-default bg-white p-2">
                <RealQrCode value={qrPayload} size={160} alt={qrCaption || "Mã QR tại cổng"} />
              </div>
              <div className="font-mono text-xs font-bold text-primary-navy">
                {qrCaption || qrPayload}
              </div>
            </div>
          ) : (
            <div className="flex w-full max-w-sm items-center justify-center gap-2 rounded-2xl bg-surface-bg p-5 text-sm font-semibold text-primary-navy">
              <ShieldCheck className={`h-5 w-5 ${status === "ALERT_BLOCKED" ? "text-error" : "text-success"}`} aria-hidden="true" />
              <span>
                {status === "ALERT_BLOCKED"
                  ? "Đã gửi cảnh báo an ninh tới nhân viên trực cổng"
                  : barrierOpen
                    ? "Thanh chắn đã mở — Mời quý khách di chuyển an toàn"
                    : "Đang chờ tín hiệu từ Trạm Điều Khiển Cổng"}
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
        <span>Màn hình công khai tại làn (FR-M4-09) — Không hiển thị tên, SĐT hay số dư ví khách hàng.</span>
      </footer>
    </div>
  );
}
