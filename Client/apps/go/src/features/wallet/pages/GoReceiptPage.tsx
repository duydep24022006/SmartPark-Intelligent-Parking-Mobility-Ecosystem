"use client";

// U09/U10 / FR-M3-18: session-scoped read-only information, not an issued payment receipt.
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { readSessionFee } from "@/features/parking/lib/session-pricing";

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function displayTime(value: string | null): string {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
    ? formatShortVnTime(value)
    : "Chưa xác nhận";
}

function displayText(value: string): string {
  return typeof value === "string" && value.trim() ? value : "Chưa xác nhận";
}

function ReceiptField({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 text-body-sm">
      <dt className="text-text-secondary">{label}</dt>
      <dd className={`min-w-0 flex-1 break-words text-right font-semibold ${mono ? "font-mono" : ""}`}>
        {value}
      </dd>
    </div>
  );
}

function GoReceiptContent() {
  const params = useSearchParams();
  const ids = params.getAll("sessionId");
  const ref = ids.length === 1 && SESSION_ID.test(ids[0] ?? "") ? ids[0] : undefined;
  const { backendConnected, userSmartId, sessionHistory, sessionPricingFreshness, refreshExtrasLive } = useGo();
  // A loaded dashboard identity is evidence of a received snapshot, not a
  // fresh read. Never use activeSession, balance deltas, local storage or
  // another reference as a substitute for this session's exact identity.
  const hasDashboard = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  const matches = hasDashboard && ref ? sessionHistory.filter((row) => row.id === ref) : [];
  const session = matches.length === 1 ? matches[0] : undefined;
  const fee = readSessionFee(session?.totalFee, session?.pricingStatus);
  const canDisplay = (session?.status === "PAID" || session?.status === "COMPLETED") && fee.kind !== "pending";
  const unavailable = !ref
    ? "Mã phiên không hợp lệ hoặc còn thiếu."
    : !hasDashboard
      ? "Chưa xác nhận dữ liệu phiên gửi. Vui lòng chờ hoặc cập nhật lại."
      : matches.length > 1
        ? "Không xác định được một phiên duy nhất trong dữ liệu đã tải."
        : !session
          ? "Không tìm thấy mã phiên trong dữ liệu đã tải của tài khoản."
          : fee.kind === "pending"
            ? "Chưa tính phí. Chưa xác nhận biên nhận cho phiên này."
            : "Chưa xác nhận biên nhận cho trạng thái phiên này.";
  const [refreshing, setRefreshing] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refreshExtrasLive();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <GoShell headerTitle="Thông tin biên nhận phiên" headerSubtitle="Chỉ xem thông tin của phiên được chọn"
      backHref="/" showBottomNav={false}>
      {hasDashboard && (
        <p className="text-body-sm text-text-secondary">
          Dữ liệu đã tải gần nhất của tài khoản (tối đa 20 phiên), chưa xác nhận cập nhật trực tiếp.
        </p>
      )}
      {hasDashboard && sessionPricingFreshness !== "ready" && (
        <p role="status" className="text-body-sm text-warning-text">Dữ liệu cũ, chưa xác nhận cập nhật. Chỉ tham khảo.</p>
      )}
      {session && canDisplay ? (
        <section aria-label="Thông tin phiên gửi xe" className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border-default bg-surface p-4">
          <StatusBadge tone={session.status === "PAID" ? "warning" : "neutral"}>
            {session.status === "PAID" ? "Đã thanh toán • Chờ ra cổng" : "Đã hoàn tất phiên"}
          </StatusBadge>
          <dl className="flex min-w-0 flex-col gap-3">
            <div className="text-body-sm">
              <dt className="text-text-secondary">Mã phiên</dt>
              <dd className="break-all font-mono font-semibold">{session.id}</dd>
            </div>
            <ReceiptField label="Bãi gửi xe" value={displayText(session.lotName)} />
            <ReceiptField label="Biển số xe" value={displayText(session.plate)} mono />
            <ReceiptField label="Giờ vào cổng" value={displayTime(session.entryAt)} />
            <ReceiptField label="Thời điểm thanh toán đã ghi nhận" value={displayTime(session.paidAt)} />
            <ReceiptField label="Thời điểm ra cổng" value={displayTime(session.exitAt)} />
            <ReceiptField label="Phí phiên ghi nhận" mono value={
              fee.kind === "known" ? formatVnd(fee.amount) : fee.label
            } />
          </dl>
          <p className="text-body-sm text-text-secondary">
            Phí phiên ghi nhận không phải xác nhận số tiền thực thu. Dữ liệu phiên chưa có mã giao dịch, nguồn tiền hoặc
            biên nhận giao dịch chính thức; thông tin này không phải hóa đơn.
          </p>
          {session.status === "PAID" && (
            <p className="text-body-sm text-warning-text">
              Đã thanh toán không đồng nghĩa xe đã ra khỏi bãi.
            </p>
          )}
        </section>
      ) : (
        <section role="status" className="rounded-xl border border-border-default bg-surface p-4 text-body-sm text-text-secondary">
          {unavailable}
          {hasDashboard && ref && matches.length === 0 && (
            <p className="mt-2">Phiên có thể không nằm trong danh sách giới hạn hiện có. Chưa xác nhận được biên nhận.</p>
          )}
        </section>
      )}
      {ref && (
        <button type="button" disabled={refreshing}
          onClick={() => void handleRefresh()}
          className="min-h-[44px] rounded-xl border border-action-blue/40 bg-surface px-3 text-sm font-semibold text-action-blue disabled:opacity-50">
          {refreshing ? "Đang cập nhật…" : "Cập nhật thông tin"}
        </button>
      )}
    </GoShell>
  );
}

export default function GoReceiptPage() {
  return (
    <Suspense fallback={null}>
      <GoReceiptContent />
    </Suspense>
  );
}
