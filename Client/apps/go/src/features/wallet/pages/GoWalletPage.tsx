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

export default function GoWalletPage() {
  const {
    mainBalance,
    bonusBalance,
    creditSummary,
    autoPay,
    toggleAutoPayLive,
    repayPostpaidLive,
    walletLimits,
    updateWalletLimitsLive,
    transactions,
  } = useGo();
  const [busy, setBusy] = useState(false);
  const [repayAmount, setRepayAmount] = useState("");
  const [oneTapLimit, setOneTapLimit] = useState("100000");
  const [dailyLimit, setDailyLimit] = useState("500000");
  const [lowBalanceThreshold, setLowBalanceThreshold] = useState("50000");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (walletLimits) {
      setOneTapLimit(String(walletLimits.oneTapLimit));
      setDailyLimit(String(walletLimits.dailyLimit));
      setLowBalanceThreshold(String(walletLimits.lowBalanceThreshold));
    }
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

  async function handleSaveLimits(e: FormEvent) {
    e.preventDefault();
    const ot = Number(oneTapLimit);
    const dl = Number(dailyLimit);
    const lb = Number(lowBalanceThreshold);
    if (!Number.isFinite(ot) || !Number.isFinite(dl) || !Number.isFinite(lb)) {
      setNotice({ tone: "error", text: "Vui lòng nhập số tiền hợp lệ cho hạn mức bảo vệ ví." });
      return;
    }
    setBusy(true);
    const res = await updateWalletLimitsLive({
      oneTapLimit: ot,
      dailyLimit: dl,
      lowBalanceThreshold: lb,
    });
    setBusy(false);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  const creditMeta = CREDIT_STATUS_VI[creditSummary.creditStatus] ?? CREDIT_STATUS_VI.INACTIVE!;

  return (
    <GoShell headerTitle="Ví SmartPark" headerSubtitle="Quản lý số dư, trả sau & hạn mức bảo vệ">
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}

      <section className="flex flex-col gap-3 rounded-2xl bg-primary-navy p-5 text-on-primary-navy">
        <div className="text-label-sm text-white/75">Số dư ví chính</div>
        <div data-testid="go-main-balance" className="font-mono text-page-title tabular-nums">
          {formatVnd(mainBalance)}
        </div>
        <div className="text-label-sm text-brand-yellow">Ví thưởng: {formatVnd(bonusBalance)}</div>
        <Link
          href="/topup"
          className="mt-2 flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-brand-yellow font-label text-label-md text-on-brand-yellow"
        >
          <PlusCircle className="h-5 w-5" aria-hidden="true" />
          <span>Nạp tiền nhanh</span>
        </Link>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Wallet className="h-4 w-4 text-primary-navy" aria-hidden="true" />
            <h2 className="font-title text-card-title">Ví trả sau SmartPark</h2>
          </div>
          <StatusBadge tone={creditMeta.tone}>{creditMeta.label}</StatusBadge>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1 text-body-sm">
          <div className="rounded-lg bg-surface-bg p-2.5">
            <div className="text-xs text-text-secondary">Hạn mức được cấp</div>
            <div className="font-mono font-semibold tabular-nums">{formatVnd(creditSummary.creditLimit)}</div>
          </div>
          <div className="rounded-lg bg-surface-bg p-2.5">
            <div className="text-xs text-text-secondary">Dư nợ hiện tại</div>
            <div className="font-mono font-semibold tabular-nums text-error">
              {formatVnd(creditSummary.creditUsed)}
            </div>
          </div>
        </div>

        {creditSummary.creditUsed > 0 ? (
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
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-action-blue" aria-hidden="true" />
          <h2 className="font-title text-card-title">Hạn mức bảo vệ ví</h2>
        </div>
        <form onSubmit={handleSaveLimits} className="grid grid-cols-1 gap-2.5 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Hạn mức trừ 1 chạm không cần PIN (VND)</span>
            <input
              type="number"
              min={0}
              step={10000}
              value={oneTapLimit}
              onChange={(e) => setOneTapLimit(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Hạn mức chi tiêu tối đa / ngày (VND)</span>
            <input
              type="number"
              min={10000}
              step={50000}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary">Ngưỡng cảnh báo số dư thấp (VND)</span>
            <input
              type="number"
              min={0}
              step={10000}
              value={lowBalanceThreshold}
              onChange={(e) => setLowBalanceThreshold(e.target.value)}
              className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm font-mono"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] rounded-lg bg-primary-navy px-4 text-xs font-semibold text-white disabled:opacity-50"
          >
            Lưu hạn mức bảo vệ ví
          </button>
        </form>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Lịch sử giao dịch gần đây</h2>
        <div className="divide-y divide-border-default">
          {transactions.length === 0 ? (
            <p className="py-3 text-center text-body-sm text-text-secondary">Chưa có giao dịch ví nào.</p>
          ) : null}
          {transactions.map((tx) => (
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
