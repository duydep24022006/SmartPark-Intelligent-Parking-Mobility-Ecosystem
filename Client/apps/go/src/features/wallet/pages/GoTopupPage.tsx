"use client";

// SRS Traceability: U19 (Napthe.vn-style Quick Top-Up with Idempotency-Key & Server Bonus), Policy D01 Sandbox
import { Suspense } from "react";
import { ShieldAlert, Wallet } from "lucide-react";
import { AlertBanner, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { TopupOrderStatusCard } from "@/features/wallet/components/TopupOrderStatusCard";
import { isTopupProvider } from "@/features/wallet/lib/topup-order";
import { useTopupFlow } from "@/features/wallet/hooks/use-topup-flow";
import { useGo } from "@/providers/GoContext";

export default function GoTopupPage() {
  const { userSmartId, walletSnapshotId } = useGo();
  // Discard only transient UI state; persisted pending/retry recovery remains owner-bound.
  return <TopupFlow key={userSmartId + ":" + (walletSnapshotId ?? "no-wallet")} />;
}

function TopupFlow() {
  const { mainBalance, bonusBalance, balanceLoaded, walletUnavailable, catalogState, channels, visiblePackages, selection, method,
    submitting, notice, retry, retryUnavailable, orderId, orderExpectation, locked, canSubmit, setCatalogAttempt, dismissOrder,
    setTracking, selectPackage, selectProvider, handleConfirm } = useTopupFlow();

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
        <TopupOrderStatusCard newOrderId={orderId} newOrderExpectation={orderExpectation} onTrackingChange={setTracking} onDismiss={dismissOrder} />
      </Suspense>

      {/* Số dư thực tế từ máy chủ (không cộng tạm / optimistic) */}
      <div className="flex items-center justify-between gap-3 rounded-xl border border-border-default bg-surface px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-tint text-primary-navy">
            <Wallet className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <div className="text-label-sm text-text-secondary">Số dư ví chính đã tải</div>
            <div className="font-mono text-mono-md font-bold tabular-nums text-text-main">
              {balanceLoaded ? formatVnd(mainBalance) : "—"}
            </div>
          </div>
        </div>
        <div className="text-right">
          <div className="text-label-sm text-text-secondary">Ví thưởng</div>
          <div className="font-mono text-body-sm font-semibold tabular-nums text-success">
            {balanceLoaded ? formatVnd(bonusBalance) : "—"}
          </div>
        </div>
      </div>

      {notice ? <AlertBanner tone="warning" title="Thông báo">{notice}</AlertBanner> : null}
      {walletUnavailable ? (
        <AlertBanner tone="warning" title="Tài khoản chưa có ví SmartPark">Chưa thể nạp tiền. Vui lòng kiểm tra tài khoản trong mục Ví.</AlertBanner>
      ) : catalogState === "LOADING" ? (
        <p role="status" className="rounded-lg border p-3 text-sm">Đang tải danh mục nạp tiền...</p>
      ) : catalogState === "ERROR" ? (
        <>
          <AlertBanner tone="warning" title="Không thể tải danh mục nạp tiền">Chưa xác nhận được các kênh và mệnh giá hiện có.</AlertBanner>
          <button type="button" onClick={() => setCatalogAttempt(n => n + 1)} className="min-h-[48px] rounded-lg border">Tải lại danh mục</button>
        </>
      ) : (
        <>
          <section className="rounded-xl border border-border-default bg-surface p-4">
            <h2 className="font-title text-card-title">1. Kênh thanh toán</h2>
            {channels.length === 0 ? <p className="mt-2 text-sm text-text-secondary">Chưa có kênh nạp Sandbox khả dụng.</p> : null}
            <div role="group" aria-label="Chọn kênh thanh toán">
              {channels.map(c => {
                const provider = c.provider;
                return isTopupProvider(provider) ? (
                <button key={c.provider} type="button" disabled={locked} aria-pressed={method === c.provider}
                  onClick={() => selectProvider(provider)}
                  className={`mt-2 min-h-[48px] w-full rounded-lg border px-3 ${method === c.provider ? "border-action-blue bg-action-tint" : "border-border-default"}`}>
                  {c.displayName}
                </button>
                ) : null;
              })}
            </div>
          </section>
          <section className="rounded-xl border border-border-default bg-surface p-4">
            <h2 className="font-title text-card-title">2. Chọn mệnh giá nạp</h2>
            {visiblePackages.length === 0 ? <p className="mt-2 text-sm text-text-secondary">Không có mệnh giá khả dụng cho kênh đã chọn.</p> : null}
            <div className="mt-3 grid grid-cols-2 gap-3" role="group" aria-label="Chọn mệnh giá">
              {visiblePackages.map(pkg => (
                <button key={pkg.packageId} type="button" disabled={locked}
                  aria-pressed={selection === pkg.packageId} onClick={() => selectPackage(pkg.packageId)}
                  className={`min-h-[80px] rounded-xl border p-3 text-left ${selection === pkg.packageId ? "border-action-blue bg-action-tint" : "border-border-default"}`}>
                  <span className="block font-mono">{formatVnd(pkg.amount)}</span>
                  <span className="text-xs text-success">+{formatVnd(pkg.bonusAmount)}</span>
                </button>
              ))}
            </div>
          </section>
          {retryUnavailable ? (
            <AlertBanner tone="warning" title="Lệnh nạp trước chưa được xác nhận">Kênh hoặc mệnh giá của lệnh cũ không còn trong danh mục. Không tạo lệnh mới để tránh nạp lặp lại.</AlertBanner>
          ) : null}
          <button type="button" disabled={!canSubmit} aria-busy={submitting}
            onClick={() => void handleConfirm()} className="min-h-[52px] rounded-xl bg-action-blue px-4 font-title text-card-title text-on-action-blue disabled:opacity-60">
            {submitting ? "Đang xử lý..." : retry ? "Thử lại an toàn" : "Xác nhận nạp Sandbox"}
          </button>
        </>
      )}
    </GoShell>
  );
}
