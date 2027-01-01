"use client";

// SRS Traceability: U17 (Go Wallet, Postpaid Repayment, Wallet Limits & Persistent Auto-Pay Toggle)
import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { PlusCircle, ShieldCheck, Wallet } from "lucide-react";
import { AlertBanner, StatusBadge, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";

const CREDIT_STATUS_VI: Record<string, { label: string; tone: "success" | "warning" | "error" | "neutral" }> = {
  ACTIVE: { label: "Đang hoạt động", tone: "success" },
  OVERDUE: { label: "Quá hạn thanh toán", tone: "warning" },
  SUSPENDED: { label: "Đang tạm khóa", tone: "error" },
  INACTIVE: { label: "Chưa kích hoạt", tone: "neutral" },
};

const LIMIT_BOUNDS = {
  oneTapLimit: { min: 10_000, max: 2_000_000, label: "Hạn mức trả 1 chạm" },
  dailyLimit: { min: 50_000, max: 20_000_000, label: "Hạn mức chi tiêu tối đa/ngày" },
  lowBalanceThreshold: { min: 0, max: 5_000_000, label: "Ngưỡng cảnh báo số dư thấp" },
} as const;

type LimitField = keyof typeof LIMIT_BOUNDS;
type LimitPayload = Record<LimitField, number>;

function validateLimitDraft(draft: Record<LimitField, string>):
  { valid: true; payload: LimitPayload } | { valid: false; field: LimitField; message: string } {
  const payload = {} as LimitPayload;
  for (const field of Object.keys(LIMIT_BOUNDS) as LimitField[]) {
    const raw = draft[field];
    const value = Number(raw);
    const bounds = LIMIT_BOUNDS[field];
    if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(value) || value < bounds.min || value > bounds.max) {
      return { valid: false, field,
        message: bounds.label + " phải là số nguyên từ " + formatVnd(bounds.min) + " đến " + formatVnd(bounds.max) + "." };
    }
    payload[field] = value;
  }
  if (payload.oneTapLimit > payload.dailyLimit) {
    return { valid: false, field: "oneTapLimit", message: "Hạn mức trả 1 chạm không được vượt hạn mức chi tiêu tối đa/ngày." };
  }
  return { valid: true, payload };
}

export default function GoWalletPage() {
  const { backendConnected, userSmartId, walletSnapshotId } = useGo();
  // Discard local form draft/notice state when the confirmed wallet owner changes.
  return <GoWalletContent key={backendConnected ? userSmartId + ":" + (walletSnapshotId ?? "no-wallet") : "disconnected"} />;
}

function GoWalletContent() {
  const {
    backendConnected,
    userSmartId,
    mainBalance,
    bonusBalance,
    creditSummary,
    autoPay,
    toggleAutoPayLive,
    repayPostpaidLive,
    walletSnapshotId,
    walletLimits,
    reloadWalletLimitsLive,
    updateWalletLimitsLive,
    transactions,
  } = useGo();
  const [busy, setBusy] = useState(false);
  const [reloadingLimits, setReloadingLimits] = useState(false);
  const [repayAmount, setRepayAmount] = useState("");
  const [oneTapLimit, setOneTapLimit] = useState("100000");
  const [dailyLimit, setDailyLimit] = useState("500000");
  const [lowBalanceThreshold, setLowBalanceThreshold] = useState("50000");
  const [displayedLimitsSnapshot, setDisplayedLimitsSnapshot] = useState<typeof walletLimits>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (walletLimits) {
      setOneTapLimit(String(walletLimits.oneTapLimit));
      setDailyLimit(String(walletLimits.dailyLimit));
      setLowBalanceThreshold(String(walletLimits.lowBalanceThreshold));
    }
    // Expose fields only after their independent snapshot has been copied.
    setDisplayedLimitsSnapshot(walletLimits);
  }, [walletLimits]);

  async function handleToggleAutoPay() {
    setBusy(true);
    const res = await toggleAutoPayLive(!autoPay);
    setBusy(false);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleRepayPostpaid(amountToPay: number) {
    if (!Number.isFinite(amountToPay) || amountToPay < 1000) {
      setNotice({ tone: "error", text: "Số tiền thanh toán dư nợ tối thiểu là 1.000đ." });
      return;
    }
    setBusy(true);
    const res = await repayPostpaidLive(amountToPay);
    setBusy(false);
    if (res.ok) setRepayAmount("");
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  const limitsValidation = validateLimitDraft({ oneTapLimit, dailyLimit, lowBalanceThreshold });
  const invalidLimitField = limitsValidation.valid ? null : limitsValidation.field;

  async function handleSaveLimits(e: FormEvent) {
    e.preventDefault();
    if (!limitsValidation.valid) {
      setNotice({ tone: "error", text: limitsValidation.message });
      return;
    }
    setBusy(true);
    const res = await updateWalletLimitsLive(limitsValidation.payload);
    setBusy(false);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  // A received identity indicates a past dashboard snapshot, not live freshness.
  const hasDashboard = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  const hasWallet = hasDashboard && walletSnapshotId !== null;
  const hasLimits = hasWallet && walletLimits !== null && displayedLimitsSnapshot === walletLimits;
  const creditMeta = CREDIT_STATUS_VI[creditSummary.creditStatus] ?? CREDIT_STATUS_VI.INACTIVE!;

  return (
    <GoShell headerTitle="Ví SmartPark" headerSubtitle="Quản lý số dư, trả sau & hạn mức bảo vệ">
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}

      <section className="flex flex-col gap-3 rounded-2xl bg-primary-navy p-5 text-on-primary-navy">
        <div className="text-label-sm text-white/75">Số dư ví chính</div>
        <div data-testid="go-main-balance" className="font-mono text-page-title tabular-nums">
          {hasWallet ? formatVnd(mainBalance) : "—"}
        </div>
        <div className="text-label-sm text-brand-yellow">Ví thưởng: {hasWallet ? formatVnd(bonusBalance) : "—"}</div>
        <p role="status" className="text-label-sm text-white/75">
          {hasWallet
            ? "Dữ liệu ví đã tải gần nhất, chưa xác nhận cập nhật trực tiếp."
            : hasDashboard ? "Tài khoản chưa có ví SmartPark."
            : "Chưa xác nhận dữ liệu ví. Vui lòng chờ hoặc cập nhật lại."}
        </p>
        {(!hasDashboard || hasWallet) ? <Link
          href="/topup"
          className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-brand-yellow font-label text-label-md text-on-brand-yellow"
        >
          <PlusCircle className="h-5 w-5" aria-hidden="true" />
          <span>Nạp tiền nhanh</span>
        </Link> : null}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary-navy" aria-hidden="true" />
            <h2 className="font-title text-card-title">Ví trả sau SmartPark</h2>
          </div>
          <StatusBadge tone={hasWallet ? creditMeta.tone : "neutral"}>{hasWallet ? creditMeta.label : "Chưa xác nhận"}</StatusBadge>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1 text-body-sm">
          <div className="rounded-lg bg-surface-bg p-2.5">
            <div className="text-xs text-text-secondary">Hạn mức được cấp</div>
            <div className="font-mono font-semibold tabular-nums">{hasWallet ? formatVnd(creditSummary.creditLimit) : "—"}</div>
          </div>
          <div className="rounded-lg bg-surface-bg p-2.5">
            <div className="text-xs text-text-secondary">Dư nợ hiện tại</div>
            <div className="font-mono font-semibold tabular-nums text-error">
              {hasWallet ? formatVnd(creditSummary.creditUsed) : "—"}
            </div>
          </div>
        </div>

        {hasWallet && creditSummary.creditUsed > 0 ? (
          <div className="flex flex-col gap-2 border-t border-border-default pt-3">
            <div className="text-xs text-text-secondary">
              Thanh toán dư nợ từ Ví chính (tự động khôi phục trạng thái nếu trả hết nợ quá hạn)
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                min={1000}
                max={creditSummary.creditUsed}
                step={1000}
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                aria-label="Số tiền thanh toán dư nợ ví trả sau (VNĐ)"
                placeholder={`Tối đa ${creditSummary.creditUsed.toLocaleString("vi-VN")}đ`}
                className="min-h-[44px] flex-1 rounded-lg border border-border-strong bg-surface px-3 text-sm"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRepayPostpaid(Number(repayAmount || creditSummary.creditUsed))}
                className="min-h-[44px] rounded-lg bg-action-blue px-3.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {repayAmount ? "Trả phần này" : "Trả toàn bộ nợ"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="flex items-center justify-between rounded-xl border border-border-default bg-surface p-4">
        <div>
          <div className="font-title text-card-title">Tự động trừ ví khi ra cổng (Auto-Pay)</div>
          <p className="text-body-sm text-text-secondary">
            Qua cổng không cần dừng chờ thanh toán thủ công.
          </p>
        </div>
        {hasWallet ? (
        <button
          type="button"
          role="switch"
          aria-checked={autoPay}
          disabled={busy}
          onClick={() => void handleToggleAutoPay()}
          className={`min-h-[44px] min-w-[76px] rounded-full px-3 text-label-sm font-semibold disabled:opacity-50 ${
            autoPay
              ? "bg-success-bg text-on-success-bg"
              : "bg-surface-subtle text-on-surface-subtle"
          }`}
        >
          {busy ? "..." : autoPay ? "Đang bật" : "Đã tắt"}
        </button>
        ) : (
          <span className="rounded-lg bg-surface-subtle px-3 py-2 text-xs text-text-secondary">Chưa xác nhận</span>
        )}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-action-blue" aria-hidden="true" />
          <h2 className="font-title text-card-title">Hạn mức bảo vệ ví</h2>
        </div>
        <p role="status" className="text-xs text-text-secondary">
          {hasLimits
            ? "Hạn mức đã tải gần nhất, chưa xác nhận cập nhật trực tiếp."
            : hasDashboard && !hasWallet ? "Tài khoản chưa có ví SmartPark."
            : "Chưa xác nhận hạn mức bảo vệ ví. Vui lòng chờ hoặc cập nhật lại."}
        </p>
        {hasWallet && !hasLimits ? (
          <button type="button" disabled={reloadingLimits}
            onClick={async () => {
              setReloadingLimits(true);
              try { await reloadWalletLimitsLive(); } finally { setReloadingLimits(false); }
            }}
            className="min-h-[44px] self-start rounded-md border border-border-strong px-4 py-2 text-label-sm">
            {reloadingLimits ? "Đang tải hạn mức..." : "Tải lại hạn mức bảo vệ ví"}
          </button>
        ) : null}
        {hasLimits ? (
        <form onSubmit={handleSaveLimits} noValidate className="grid grid-cols-1 gap-2.5 text-xs">
          <p id="wallet-limits-hint" className="text-text-secondary">Nhập số nguyên VND. Hạn mức 1 chạm không vượt hạn mức ngày.</p>
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Hạn mức trừ 1 chạm không cần PIN (VND)</span>
            <input
              type="number"
              min={LIMIT_BOUNDS.oneTapLimit.min}
              max={LIMIT_BOUNDS.oneTapLimit.max}
              step={1}
              required
              inputMode="numeric"
              aria-invalid={invalidLimitField === "oneTapLimit"}
              aria-describedby={invalidLimitField === "oneTapLimit" ? "wallet-limits-hint wallet-limits-error" : "wallet-limits-hint"}
              value={oneTapLimit}
              onChange={(e) => setOneTapLimit(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Hạn mức chi tiêu tối đa / ngày (VND)</span>
            <input
              type="number"
              min={LIMIT_BOUNDS.dailyLimit.min}
              max={LIMIT_BOUNDS.dailyLimit.max}
              step={1}
              required
              inputMode="numeric"
              aria-invalid={invalidLimitField === "dailyLimit"}
              aria-describedby={invalidLimitField === "dailyLimit" ? "wallet-limits-hint wallet-limits-error" : "wallet-limits-hint"}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Ngưỡng cảnh báo số dư thấp (VND)</span>
            <input
              type="number"
              min={LIMIT_BOUNDS.lowBalanceThreshold.min}
              max={LIMIT_BOUNDS.lowBalanceThreshold.max}
              step={1}
              required
              inputMode="numeric"
              aria-invalid={invalidLimitField === "lowBalanceThreshold"}
              aria-describedby={invalidLimitField === "lowBalanceThreshold" ? "wallet-limits-hint wallet-limits-error" : "wallet-limits-hint"}
              value={lowBalanceThreshold}
              onChange={(e) => setLowBalanceThreshold(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          {!limitsValidation.valid ? <p id="wallet-limits-error" role="status" className="text-error">{limitsValidation.message}</p> : null}
          <button
            type="submit"
            disabled={busy || !limitsValidation.valid}
            className="min-h-[44px] rounded-lg bg-primary-navy px-4 text-xs font-semibold text-white disabled:opacity-50"
          >
            Lưu hạn mức bảo vệ ví
          </button>
        </form>
        ) : null}
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Lịch sử giao dịch gần đây</h2>
        <div className="divide-y divide-border-default">
          {!hasWallet ? (
            <p className="py-3 text-center text-body-sm text-text-secondary">{hasDashboard ? "Tài khoản chưa có ví SmartPark." : "Chưa xác nhận lịch sử giao dịch."}</p>
          ) : null}
          {hasWallet && transactions.length === 0 ? (
            <p className="py-3 text-center text-body-sm text-text-secondary">Chưa có giao dịch ví nào.</p>
          ) : null}
          {hasWallet && transactions.map((tx) => (
            <div key={tx.id} className="flex items-center justify-between py-2.5 text-body-sm">
              <div>
                <div className="font-medium text-text-main">{tx.title}</div>
                <div className="text-xs text-text-secondary">{tx.time}</div>
              </div>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  tx.type === "TOPUP" ? "text-success" : "text-text-main"
                }`}
              >
                {tx.type === "TOPUP" ? "+" : ""}
                {formatVnd(tx.amount)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </GoShell>
  );
}
