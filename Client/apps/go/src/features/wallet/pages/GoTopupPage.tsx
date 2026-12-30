"use client";

// SRS Traceability: U19 (Napthe.vn-style Quick Top-Up with Idempotency-Key & Server Bonus), Policy D01 Sandbox
import { Suspense } from "react";
import { ShieldAlert, Wallet } from "lucide-react";
import { AlertBanner, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { TopupOrderStatusCard } from "@/features/wallet/components/TopupOrderStatusCard";
import { isValidOrderUuid } from "@/features/wallet/lib/topup-order";
import { useTopupFlow } from "@/features/wallet/hooks/use-topup-flow";
import { useGo } from "@/providers/GoContext";

export default function GoTopupPage() {
  const { userSmartId } = useGo();
  return <TopupFlow key={userSmartId} />;
}

function TopupFlow() {
  const { mainBalance, bonusBalance, catalog, selection, method, submitting, notice, retry, orderId, tracking,
    selected, setCatalogAttempt, setOrderId, setTracking, setSelection, setMethod, setRetry, setNotice, inFlight, intent, handleConfirm } = useTopupFlow();

  return (
    <GoShell
      headerTitle="Nạp tiền nhanh"
      headerSubtitle="Nạp ví SmartPark • Tối đa 2 thao tác"
      backHref="/wallet"
      showBottomNav={false}
    >
      {/* Môi trường Sandbox minh bạch — tuyệt đối không giả lập QR ngân hàng thật */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-warning/40 bg-warning-bg/70 p-3 text-xs text-on-warning-bg"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-text" aria-hidden="true" />
        <div>
          <strong className="font-semibold">[CHẾ ĐỘ SANDBOX KIỂM THỬ]</strong> Chỉ mô phỏng nạp ví thử nghiệm nội bộ, không phát sinh thu tiền thật và không tạo mã QR thanh toán ngân hàng thật. Số dư chỉ cập nhật sau khi máy chủ xác nhận.
        </div>
      </div>

      {/* SP-07A Gateway Order Return & Bounded Status Polling (chỉ hiển thị khi có orderId hợp lệ) */}
      <Suspense fallback={null}>
        <TopupOrderStatusCard newOrderId={orderId} onTrackingChange={setTracking} onDismiss={() => { setOrderId(null); }} />
      </Suspense>

      {/* Số dư thực tế từ máy chủ (không cộng tạm / optimistic) */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-surface px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-tint text-primary-navy">
            <Wallet className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-label-sm text-text-secondary">Số dư ví chính hiện tại</div>
            <div className="font-mono text-mono-md font-bold tabular-nums text-text-main">
              {formatVnd(mainBalance)}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-label-sm text-text-secondary">Ví thưởng</div>
          <div className="font-mono text-body-sm font-semibold tabular-nums text-success">
            {formatVnd(bonusBalance)}
          </div>
        </div>
      </div>

      {notice ? <AlertBanner tone="warning" title="Thông báo">{notice}</AlertBanner> : null}
      {!catalog ? (
        <button type="button" onClick={() => setCatalogAttempt(n => n + 1)} className="min-h-[48px] rounded-lg border">Tải lại danh mục</button>
      ) : (
        <>
        <section className="rounded-xl border border-border-default bg-surface p-4">
          <h2 className="font-title text-card-title">1. Chọn mệnh giá nạp</h2>
          <div className="mt-3 grid grid-cols-2 gap-3" role="group" aria-label="Chọn mệnh giá">
            {catalog.packages.filter(p => isValidOrderUuid(p.packageId)).map(pkg => (
              <button key={pkg.packageId} type="button" disabled={retry || submitting || Boolean(orderId) || tracking}
                aria-pressed={selection === pkg.packageId}
                onClick={() => { if (!retry && !inFlight.current && selection !== pkg.packageId) { setSelection(pkg.packageId); intent.current = null; setRetry(false); setNotice(""); } }}
                className={`min-h-[80px] rounded-xl border p-3 text-left ${selection === pkg.packageId ? "border-action-blue bg-action-tint" : "border-border-default"}`}>
                <span className="block font-mono">{formatVnd(pkg.amount)}</span>
                <span className="text-xs text-success">+{formatVnd(pkg.bonusAmount)}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="rounded-xl border border-border-default bg-surface p-4">
          <h2 className="font-title text-card-title">2. Kênh thanh toán</h2>
          {catalog.channels.map(c => (
            <button key={c.provider} type="button" disabled={retry || c.provider !== "VNPAY" || submitting || Boolean(orderId) || tracking}
              aria-pressed={method === c.provider}
              onClick={() => { if (!retry && !inFlight.current && method !== c.provider) { setMethod(c.provider); intent.current = null; setRetry(false); } }}
              className="mt-2 min-h-[48px] w-full rounded-lg border border-border-default px-3">{c.displayName}</button>
          ))}
        </section>
        <button type="button" disabled={!selected || method !== "VNPAY" || submitting || Boolean(orderId) || tracking} aria-busy={submitting}
          onClick={() => void handleConfirm()} className="min-h-[52px] rounded-xl bg-action-blue px-4 font-title text-card-title text-on-action-blue disabled:opacity-60">
          {submitting ? "Đang xử lý..." : retry ? "Thử lại an toàn" : "Xác nhận nạp Sandbox"}
        </button>
        </>
      )}
    </GoShell>
  );
}
