"use client";

// SRS Traceability: U16 (Offline Backup Exit Voucher — ISO QR + localStorage offline fallback)
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { Copy, WifiOff } from "lucide-react";
import { GoShell } from "@/components/GoShell";
import { useGo, type GoActiveSession } from "@/providers/GoContext";

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

interface OfflineSnapshot {
  userSmartId: string;
  activeSession: GoActiveSession;
  sessionPaid: boolean;
  savedAt: string;
}

export default function GoOfflineVoucherPage() {
  const { activeSession, sessionPaid, userSmartId } = useGo();
  const [cached, setCached] = useState<OfflineSnapshot | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("smartpark_go_offline_snapshot");
      if (raw) {
        setCached(JSON.parse(raw) as OfflineSnapshot);
      }
    } catch {
      setCached(null);
    }
  }, [activeSession]);

  const effectiveSession = activeSession ?? cached?.activeSession ?? null;
  const effectivePaid = activeSession ? sessionPaid : Boolean(cached?.sessionPaid);
  const effectiveSmartId = userSmartId && userSmartId !== "—" ? userSmartId : cached?.userSmartId ?? "—";
  const isAvailable = Boolean(effectiveSession);
  const voucherCode = effectiveSession ? `OFF-${effectiveSession.shortCode}` : "CHƯA KHẢ DỤNG";

  async function handleCopy() {
    if (!isAvailable) return;
    try {
      await navigator.clipboard.writeText(voucherCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <GoShell
      headerTitle="Phiếu ra dự phòng"
      headerSubtitle="Dùng khi hầm xe mất sóng Internet"
      backHref="/smartpass"
      showBottomNav={false}
    >
      <section className="flex flex-col items-center gap-3 rounded-2xl border border-border-default bg-surface p-5 text-center">
        <span
          data-testid="offline-badge"
          className={`inline-flex items-center gap-1.5 rounded-sm px-3 py-1 font-label text-label-sm ${
            isAvailable
              ? "bg-success-bg text-on-success-bg"
              : "bg-error-bg text-on-error-bg"
          }`}
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {isAvailable
              ? effectivePaid
                ? "Đã thanh toán • Sẵn sàng ra cổng"
                : "Sẵn sàng dự phòng Offline"
              : "Không khả dụng"}
          </span>
        </span>
        <div className="font-mono text-mono-lg text-text-main">
          {effectiveSession
            ? `${effectiveSession.plate} • #${effectiveSession.shortCode}`
            : "Chưa có phiên gửi đang hoạt động"}
        </div>
        <div className="text-body-sm text-text-secondary">
          {effectiveSession
            ? `${effectiveSession.lotName} • Vào lúc ${effectiveSession.entryTime}`
            : `Tài khoản ${effectiveSmartId} hiện chưa có xe trong bãi. Phiếu dự phòng sẽ tự động đồng bộ khi xe đi qua cổng vào.`}
        </div>

        {isAvailable ? (
          <div className="flex h-48 w-48 items-center justify-center rounded-xl border-2 border-primary-navy bg-white p-2">
            <RealQrCode
              value={`${voucherCode}|${effectiveSession!.plate}`}
              size={176}
              alt={`Mã QR dự phòng ${voucherCode}`}
            />
          </div>
        ) : null}

        <div className="flex w-full items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface-bg px-4 py-3">
          <span className="font-mono text-page-title-mobile tracking-widest text-primary-navy">
            {voucherCode}
          </span>
          {isAvailable ? (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-text-main"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copied ? "Đã chép" : "Sao chép"}</span>
            </button>
          ) : null}
        </div>

        <p className="text-body-sm text-text-secondary">
          {isAvailable
            ? "Đưa mã QR hoặc mã ký tự này cùng biển số xe cho bảo vệ kiểm tra khi hầm xe mất mạng. Dữ liệu đã được lưu cục bộ trên máy."
            : "Không thể phát hành phiếu dự phòng khi không có phiên gửi xe hợp lệ trên hệ thống."}
        </p>
      </section>
    </GoShell>
  );
}
