"use client";

// SRS Traceability: U10 (Session Payment & Receipt — Bonus-First Wallet / Postpaid & PAID !== EXITED invariant)
import Link from "next/link";
import { useState } from "react";
import { AlertBanner, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { readSessionFee } from "@/features/parking/lib/session-pricing";

export default function GoPaymentPage() {
  const { mainBalance, bonusBalance, creditSummary, sessionPaid, sessionPricingFreshness, activeSession, payCurrentSession } = useGo();
  const [usePostpaid, setUsePostpaid] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const fee = readSessionFee(activeSession?.fee, activeSession?.pricingStatus, sessionPricingFreshness);
  const canPay = Boolean(activeSession && fee.kind === "known" && !sessionPaid);
  const postpaidAvailable = fee.kind === "known" &&
    creditSummary.creditEnabled &&
    creditSummary.creditStatus === "ACTIVE" &&
    creditSummary.creditLimit - creditSummary.creditUsed >= fee.amount;
  const selectedPostpaid = usePostpaid && postpaidAvailable;

  async function handlePay() {
    if (!activeSession) {
      setFeedback({ ok: false, message: "Hiện chưa có phiên gửi xe đang hoạt động để thanh toán." });
      return;
    }
    if (fee.kind !== "known") {
      setFeedback({ ok: false, message: `${fee.label}. Chưa thể thanh toán.` });
      return;
    }
    if (!canPay) return;
    setSubmitting(true);
    const res = await payCurrentSession(selectedPostpaid);
    setSubmitting(false);
    setFeedback(res);
  }

  return (
    <GoShell
      headerTitle="Thanh toán phiên gửi xe"
      headerSubtitle={
        activeSession
          ? `Phiên #${activeSession.shortCode} • ${activeSession.lotName}`
          : "Chưa có phiên gửi xe"
      }
      backHref="/smartpass"
      showBottomNav={false}
    >
      {feedback ? (
        <AlertBanner tone={feedback.ok ? "success" : "error"}>{feedback.message}</AlertBanner>
      ) : null}

      <section className="flex flex-col gap-3 rounded-2xl border border-border-default bg-surface p-5">
        <div className="flex justify-between text-body-sm">
          <span className="text-text-secondary">Biển số xe</span>
          <strong className="font-mono">{activeSession?.plate ?? "—"}</strong>
        </div>
        <div className="flex justify-between text-body-sm">
          <span className="text-text-secondary">Giờ vào cổng</span>
          <strong>{activeSession?.entryTime ?? "—"}</strong>
        </div>
        <div className="flex justify-between text-body-sm">
          <span className="text-text-secondary">Ví thưởng (ưu tiên trừ trước)</span>
          <strong className="font-mono tabular-nums text-success">{formatVnd(bonusBalance)}</strong>
        </div>
        <div className="flex justify-between text-body-sm">
          <span className="text-text-secondary">Số dư ví chính</span>
          <strong className="font-mono tabular-nums">{formatVnd(mainBalance)}</strong>
        </div>
        <div className="flex justify-between border-t border-border-default pt-3 text-body-md">
          <span className="font-semibold">Tổng tiền thanh toán</span>
          <strong className="font-mono text-mono-lg tabular-nums text-action-blue">
            {fee.kind === "known" ? formatVnd(fee.amount) : activeSession ? fee.label : "Chưa có phiên gửi xe"}
          </strong>
        </div>
      </section>

      {canPay ? (
        <section className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-4 text-body-sm">
          <div className="font-semibold text-primary-navy">Nguồn tiền thanh toán</div>
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-border-strong p-3">
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="paySource"
                checked={!selectedPostpaid}
                onChange={() => setUsePostpaid(false)}
              />
              <div>
                <div className="font-medium">Ví SmartPark (Ví thưởng → Ví chính)</div>
                <div className="text-xs text-text-secondary">
                  Khả dụng: {formatVnd(bonusBalance + mainBalance)}
                </div>
              </div>
            </div>
          </label>
          <label
            className={`flex items-center justify-between rounded-lg border p-3 ${
              postpaidAvailable
                ? "cursor-pointer border-border-strong"
                : "cursor-not-allowed border-border-default opacity-50"
            }`}
          >
            <div className="flex items-center gap-2">
              <input
                type="radio"
                name="paySource"
                disabled={!postpaidAvailable}
                checked={selectedPostpaid}
                onChange={() => setUsePostpaid(true)}
              />
              <div>
                <div className="font-medium">Ví trả sau SmartPark</div>
                <div className="text-xs text-text-secondary">
                  Hạn mức còn lại: {formatVnd(Math.max(0, creditSummary.creditLimit - creditSummary.creditUsed))}
                </div>
              </div>
            </div>
          </label>
        </section>
      ) : null}

      {activeSession && fee.kind !== "known" ? (
        <AlertBanner tone="info">{fee.label}. Chưa thể chọn nguồn tiền hoặc thanh toán. Vui lòng cập nhật lại khi có phí được xác nhận.</AlertBanner>
      ) : (
        <AlertBanner tone="info">
          Thanh toán thành công không đồng nghĩa xe đã ra khỏi bãi. Vui lòng đưa mã SmartPass tại cổng
          ra để hoàn tất phiên gửi.
        </AlertBanner>
      )}

      {sessionPaid && fee.kind === "known" ? (
        <Link
          href="/smartpass"
          className="flex min-h-[52px] items-center justify-center rounded-xl bg-brand-yellow font-title text-card-title text-on-brand-yellow"
        >
          Mở SmartPass để qua cổng ra
        </Link>
      ) : canPay && fee.kind === "known" ? (
        <button
          type="button"
          disabled={submitting}
          onClick={() => void handlePay()}
          className="min-h-[52px] rounded-xl bg-action-blue font-title text-card-title text-on-action-blue disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting
            ? "Đang xử lý thanh toán..."
            : selectedPostpaid
              ? `Thanh toán ${formatVnd(fee.amount)} bằng Ví trả sau`
              : `Thanh toán ${formatVnd(fee.amount)} bằng Ví SmartPark`}
        </button>
      ) : (
        <p role="status" className="rounded-xl border border-border-default bg-surface p-3 text-center text-sm text-text-secondary">
          {activeSession ? "Chưa thể thanh toán" : "Chưa có phiên gửi xe để thanh toán"}
        </p>
      )}
    </GoShell>
  );
}
