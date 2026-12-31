"use client";

// SRS Traceability: U00 (Go Mobile Home — Live Session, Wallet, SmartPass, Quick Utilities, Loyalty & Reservations)
import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  Award,
  Building2,
  CalendarCheck,
  Headphones,
  MapPin,
  PlusCircle,
  QrCode,
  RefreshCw,
  Sparkles,
  Ticket,
} from "lucide-react";
import { StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { readSessionFee } from "@/features/parking/lib/session-pricing";

export default function GoHomePage() {
  const {
    backendConnected,
    mainBalance,
    bonusBalance,
    sessionPaid,
    sessionPricingFreshness,
    activeSession,
    vehicles,
    reservations,
    loyaltyOverview,
    refreshExtrasLive,
  } = useGo();
  const [refreshing, setRefreshing] = useState(false);
  const activeFee = readSessionFee(activeSession?.fee, activeSession?.pricingStatus, sessionPricingFreshness);
  const primaryPlate = activeSession?.plate ?? vehicles[0]?.plate ?? "Chưa đăng ký xe";
  const activeReservation = reservations.find(
    (r) => r.status === "CONFIRMED" || r.status === "PENDING"
  );

  async function handleRefresh() {
    setRefreshing(true);
    await refreshExtrasLive();
    setRefreshing(false);
  }

  return (
    <GoShell>
      {/* Live Sync Bar */}
      <div className="flex items-center justify-between rounded-xl border border-border-default bg-surface px-3.5 py-2.5 text-xs">
        <div className="flex items-center gap-2">
          <StatusBadge tone={backendConnected ? "success" : "warning"}>
            {backendConnected ? "Trực tuyến" : "Đang kết nối"}
          </StatusBadge>
          {loyaltyOverview ? (
            <span className="inline-flex items-center gap-1 font-medium text-text-secondary">
              <Award className="h-3.5 w-3.5 text-brand-yellow" aria-hidden="true" />
              {loyaltyOverview.tier} • {loyaltyOverview.pointsBalance.toLocaleString("vi-VN")} điểm
            </span>
          ) : null}
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefresh()}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-md px-3 py-2 font-semibold text-action-blue hover:bg-surface-bg disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Làm mới</span>
        </button>
      </div>

      {/* Wallet Summary Card */}
      <section className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div>
          <div className="text-label-sm text-text-secondary">Ví chính SmartPark</div>
          <div className="font-mono text-page-title-mobile tabular-nums text-text-main">
            {formatVnd(mainBalance)}
          </div>
          <div className="text-label-sm text-success">Ví thưởng: {formatVnd(bonusBalance)}</div>
        </div>
        <Link
          href="/topup"
          className="flex min-h-[48px] items-center gap-2 rounded-md bg-action-blue px-4 py-2 font-label text-label-md text-on-action-blue"
        >
          <PlusCircle className="h-5 w-5" aria-hidden="true" />
          <span>Nạp tiền</span>
        </Link>
      </section>

      {/* Prominent SmartPass Action Card */}
      <Link
        href="/smartpass"
        className="flex items-center justify-between gap-4 rounded-2xl bg-brand-yellow p-5 text-on-brand-yellow shadow-sm"
      >
        <div className="flex flex-col gap-1">
          <h2 className="font-title text-section-title">SmartPass vào/ra bãi</h2>
          <p className="text-body-sm text-on-brand-yellow/90">
            {primaryPlate} • Đưa mã QR cho bảo vệ hoặc cổng
          </p>
          <span className="mt-1 inline-flex items-center gap-1 font-label text-label-md underline">
            Mở mã QR ngay <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
        <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-surface text-primary-navy">
          <QrCode className="h-10 w-10" aria-hidden="true" />
        </div>
      </Link>

      {/* Live Active vs Idle Session Card */}
      {activeSession ? (
        <section className="flex flex-col gap-3 rounded-xl border border-action-blue bg-surface p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-label-sm font-semibold text-action-blue">
                {activeFee.kind !== "known" ? activeFee.label : sessionPaid ? "ĐÃ THANH TOÁN • CHỜ RA CỔNG" : `ĐANG GỬI XE • #${activeSession.shortCode}`}
              </span>
              <h3 className="font-title text-card-title text-text-main">{activeSession.lotName}</h3>
              <p className="text-body-sm text-text-secondary">
                Vào lúc {activeSession.entryTime} • Biển số {activeSession.plate}
              </p>
            </div>
            <div className="text-right">
              <span className="block text-label-sm text-text-secondary">{sessionPaid && activeFee.kind === "known" ? "Còn phải trả" : "Phí tạm tính"}</span>
              <span className="font-mono text-mono-lg tabular-nums text-action-blue">
                {activeFee.kind === "known" ? (sessionPaid ? "0 ₫" : formatVnd(activeFee.amount)) : activeFee.label}
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/smartpass"
              className="flex min-h-[48px] items-center justify-center rounded-lg border border-border-strong font-label text-label-sm text-text-main"
            >
              Chi tiết &amp; Vị trí
            </Link>
            {activeFee.kind === "known" ? (
              <Link
                href={sessionPaid ? `/receipt?sessionId=${encodeURIComponent(activeSession.id)}` : "/payment"}
                className="flex min-h-[48px] items-center justify-center rounded-lg bg-action-blue font-label text-label-sm text-on-action-blue"
              >
                {sessionPaid ? "Xem biên nhận" : "Thanh toán"}
              </Link>
            ) : (
              <span role="status" className="flex min-h-[48px] items-center justify-center rounded-lg border border-border-default bg-surface-bg px-2 text-center text-label-sm text-text-secondary">
                {activeFee.kind === "pending" ? "Chờ tính phí" : "Chưa xác nhận phí"}
              </span>
            )}
          </div>
        </section>
      ) : (
        <section className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-surface p-4">
          <div>
            <h3 className="font-title text-card-title text-text-main">Chưa có xe đang gửi</h3>
            <p className="text-body-sm text-text-secondary">
              Tìm bãi gần bạn hoặc mở SmartPass khi đến cổng.
            </p>
          </div>
          <Link
            href="/discover"
            className="flex min-h-[48px] shrink-0 items-center justify-center rounded-lg bg-primary-navy px-4 font-label text-label-sm text-on-primary-navy"
          >
            Tìm bãi
          </Link>
        </section>
      )}

      {/* Active Reservation Banner (if any) */}
      {activeReservation ? (
        <Link
          href="/booking"
          className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-surface p-3.5 text-xs"
        >
          <div>
            <div className="font-semibold text-primary-navy">
              Đang giữ suất tại {activeReservation.lotName}
            </div>
            <div className="text-text-secondary">
              {activeReservation.plate} • Giữ đến {formatShortVnTime(activeReservation.holdUntil)}
            </div>
          </div>
          <StatusBadge tone="success">Đang giữ suất</StatusBadge>
        </Link>
      ) : null}

      {/* Quick Utilities 3x2 Grid — Stitch V22 U00 */}
      <section aria-label="Tiện ích nhanh" className="grid grid-cols-3 gap-3">
        <Link
          href="/discover"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-action-tint text-on-action-tint">
            <MapPin className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Tìm bãi</span>
        </Link>
        <Link
          href="/booking"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-yellow-tint text-on-yellow-tint">
            <CalendarCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Đặt chỗ</span>
        </Link>
        <Link
          href="/profile?tab=PASSES"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-success-bg text-on-success-bg">
            <Ticket className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Vé tháng</span>
        </Link>
        <Link
          href="/profile?tab=PASSES"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-primary-tint text-on-primary-tint">
            <Building2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Cư dân</span>
        </Link>
        <Link
          href="/offline-voucher"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-yellow-tint text-on-yellow-tint">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Phiếu Offline</span>
        </Link>
        <Link
          href="/profile?tab=SUPPORT"
          className="flex min-h-[92px] flex-col items-center justify-center gap-2 rounded-xl border border-border-default bg-surface p-3 text-center"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-md bg-surface-subtle text-on-surface-subtle">
            <Headphones className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="font-label text-label-sm text-text-main">Hỗ trợ</span>
        </Link>
      </section>
    </GoShell>
  );
}
