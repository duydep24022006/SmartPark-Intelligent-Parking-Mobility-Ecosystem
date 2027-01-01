"use client";

// SRS Traceability: U16 (Offline Backup Exit Voucher — reference only, never gate authority).
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Copy, WifiOff } from "lucide-react";
import { GoShell } from "@/components/GoShell";
import { useGo, type GoActiveSession } from "@/providers/GoContext";

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

const CACHE_KEY = "smartpark_go_offline_snapshot";
type SessionReference = Pick<GoActiveSession, "id" | "shortCode" | "lotName" | "plate" | "entryTime">;

function safeText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\x00-\x1f\x7f-\x9f]/.test(value);
}

/** Only the fields used by the reference QR and description; no cached fee/payment authority. */
function sessionReference(value: unknown): SessionReference | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const s = value as Record<string, unknown>;
  if (typeof s.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(s.id) ||
      s.shortCode !== s.id.slice(0, 8).toUpperCase() ||
      typeof s.plate !== "string" || !/^[A-Z0-9]{5,20}$/.test(s.plate) ||
      !safeText(s.lotName, 200) || !safeText(s.entryTime, 80) ||
      typeof s.status !== "string" || !["ACTIVE", "AWAITING_PAYMENT", "PAID"].includes(s.status)) return null;
  return {id:s.id,shortCode:s.shortCode,lotName:s.lotName,plate:s.plate,entryTime:s.entryTime};
}

/** Local cache is untrusted. It may supply the saved timestamp for this exact
 * current-account session, but cannot create/resurrect a session or grant access. */
function matchingSavedAt(raw: string | null, owner: string, current: SessionReference): string | null {
  if (!raw) return null;
  try {
    const snapshot: unknown = JSON.parse(raw);
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return null;
    const s = snapshot as Record<string, unknown>;
    const cached = sessionReference(s.activeSession);
    if (s.userSmartId !== owner || !cached || cached.id !== current.id || cached.shortCode !== current.shortCode ||
        cached.plate !== current.plate || cached.lotName !== current.lotName || cached.entryTime !== current.entryTime ||
        typeof s.sessionPaid !== "boolean" || typeof s.savedAt !== "string") return null;
    const time = Date.parse(s.savedAt);
    return Number.isFinite(time) && new Date(time).toISOString() === s.savedAt ? s.savedAt : null;
  } catch { return null; }
}

export default function GoOfflineVoucherPage() {
  const { activeSession, backendConnected, sessionPricingFreshness, offlineVoucherReferenceAllowed, userSmartId } = useGo();
  const [saved, setSaved] = useState<{ scope: string; at: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<number | null>(null);
  const ownerConfirmed = backendConnected && safeText(userSmartId, 80) && userSmartId !== "—" && userSmartId !== "-";
  const fresh = sessionPricingFreshness === "ready";
  const stale = sessionPricingFreshness === "error";

  // The provider's current/last-loaded session is the only reference source.
  // Fresh no-session wins over localStorage, including if removing its key failed.
  // During auth/refresh or absent owner no old plate or QR may be displayed.
  const effectiveSession = ownerConfirmed && offlineVoucherReferenceAllowed && (fresh || stale) ? sessionReference(activeSession) : null;
  const scope = effectiveSession ? JSON.stringify([userSmartId,effectiveSession.id,effectiveSession.plate,effectiveSession.entryTime]) : "";
  const liveScope = useRef(scope);
  liveScope.current = scope;
  const isAvailable = effectiveSession !== null;
  const voucherCode = effectiveSession ? `OFF-${effectiveSession.shortCode}` : "CHƯA KHẢ DỤNG";

  useEffect(() => {
    if (!scope || !effectiveSession) { setSaved(null); return; }
    const read = () => {
      try {
        const at = matchingSavedAt(window.localStorage.getItem(CACHE_KEY), userSmartId, effectiveSession);
        setSaved(at ? {scope,at} : null);
      } catch { setSaved(null); }
    };
    read();
    window.addEventListener("storage", read);
    return () => window.removeEventListener("storage", read);
    // The scope changes on owner, reference or freshness loss; never read a different account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, sessionPricingFreshness, activeSession]);

  useEffect(() => {
    setCopied(false);
    return () => { if (copyTimer.current !== null) window.clearTimeout(copyTimer.current); };
  }, [scope]);

  async function handleCopy() {
    if (!isAvailable || !scope) return;
    const requestedScope=scope;
    try {
      await navigator.clipboard.writeText(voucherCode);
      if (liveScope.current !== requestedScope) return;
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current=window.setTimeout(() => setCopied(false), 2000);
    } catch { if(liveScope.current===requestedScope)setCopied(false); }
  }

  const savedAt = saved?.scope === scope ? saved.at : null;
  const unavailableMessage = fresh && ownerConfirmed
    ? `Tài khoản ${userSmartId} hiện chưa có phiên gửi xe đang hoạt động.`
    : sessionPricingFreshness === "loading"
      ? "Đang kiểm tra phiên hiện tại. Chưa hiển thị dữ liệu cũ."
      : "Chưa có tham chiếu phiên của tài khoản đã được xác nhận trong phiên làm việc này.";

  return (
    <GoShell
      headerTitle="Phiếu ra dự phòng"
      headerSubtitle="Tham chiếu phiên khi mất kết nối"
      backHref="/smartpass"
      showBottomNav={false}
    >
      <section className="flex flex-col items-center gap-3 rounded-2xl border border-border-default bg-surface p-5 text-center">
        <span
          data-testid="offline-badge"
          className={`inline-flex items-center gap-1.5 rounded-sm px-3 py-1 font-label text-label-sm ${
            isAvailable ? "bg-warning-bg text-on-warning-bg" : "bg-surface-bg text-text-secondary"
          }`}
        >
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isAvailable ? stale ? "Dữ liệu cũ • Chỉ tham chiếu" : "Thông tin phiên đã tải • Chỉ tham chiếu" : "Không khả dụng"}</span>
        </span>
        <div className="font-mono text-mono-lg break-words text-text-main">
          {effectiveSession ? `${effectiveSession.plate} • #${effectiveSession.shortCode}` : "Chưa có tham chiếu phiên"}
        </div>
        <div className="text-body-sm break-words text-text-secondary">
          {effectiveSession ? `${effectiveSession.lotName} • Vào lúc ${effectiveSession.entryTime}` : unavailableMessage}
        </div>

        {effectiveSession ? (
          <div className="flex h-48 w-48 max-w-full items-center justify-center rounded-xl border-2 border-primary-navy bg-white p-2">
            <RealQrCode
              value={`${voucherCode}|${effectiveSession.plate}`}
              size={176}
              alt={`Mã QR tham chiếu ${voucherCode}`}
            />
          </div>
        ) : null}

        <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-border-strong bg-surface-bg px-4 py-3">
          <span className="font-mono text-page-title-mobile break-words tracking-widest text-primary-navy">
            {voucherCode}
          </span>
          {isAvailable ? (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-text-main"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{copied ? "Đã chép" : "Sao chép"}</span>
            </button>
          ) : null}
        </div>

        {isAvailable && stale && (
          <p role="status" className="text-body-sm text-text-secondary">
            {savedAt ? `Lần lưu gần nhất: ${new Date(savedAt).toLocaleString("vi-VN")}.` : "Thông tin từ lần tải gần nhất trong phiên này."} Chưa xác nhận trạng thái hiện tại.
          </p>
        )}
        <p className="text-body-sm text-text-secondary">
          {isAvailable
            ? "Mã chỉ để bảo vệ tra cứu cùng biển số xe; không phải SmartPass, xác nhận thanh toán hoặc quyền ra cổng. Nhân viên phải đối chiếu và xác nhận trên hệ thống trước khi cho xe ra."
            : "Không hiển thị phiếu dự phòng khi chưa xác nhận được phiên của tài khoản hiện tại."}
        </p>
      </section>
    </GoShell>
  );
}
