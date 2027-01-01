"use client";

// SRS Traceability: U05 (SmartPass Dynamic QR 60s single-use), U29 (Journey State), U08 (Find My Car)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Copy, RefreshCw, Sparkles, UserCheck, WifiOff } from "lucide-react";
import { StatusBadge, formatShortVnTime, formatVnd, type LiveSmartPassQrResponse } from "@smartpark/ui";
import { walkInEntryUiEnabled } from "../api/walk-in-entry";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { readSessionFee } from "@/features/parking/lib/session-pricing";

const LiveCameraScanner = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.LiveCameraScanner),
  { ssr: false }
);

const RealQrCode = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.RealQrCode),
  { ssr: false }
);

type QrDisplayPhase = "idle" | "loading" | "ready" | "unavailable";

export function SmartPassQrCard({
  enabled,
  smartId,
  issue,
}: {
  enabled: boolean;
  smartId: string;
  issue: ReturnType<typeof useGo>["issueSmartPassQrLive"];
}) {
  const [qrData, setQrData] = useState<LiveSmartPassQrResponse | null>(null);
  const [phase, setPhase] = useState<QrDisplayPhase>("idle");
  const [now, setNow] = useState(0);
  const [copied, setCopied] = useState(false);
  const issueRef = useRef(issue);
  const lifecycle = useRef({ version: 0, inFlight: false, copyTimer: null as number | null });

  useEffect(() => {
    issueRef.current = issue;
  }, [issue]);

  const fetchFreshQr = useCallback(async () => {
    const state = lifecycle.current;
    if (!enabled || state.inFlight) return;
    const version = ++state.version;
    state.inFlight = true;
    setQrData(null);
    setPhase("loading");
    setCopied(false);
    try {
      const result = await issueRef.current();
      if (version !== state.version) return;
      const checkedAt = Date.now();
      const data = result.ok ? result.data : undefined;
      const expiry = data ? Date.parse(data.expiresAt) : NaN;
      const issued = data ? Date.parse(data.issuedAt) : NaN;
      setNow(checkedAt);
      // Presentation only: show a received code only for this account and a
      // coherent, not-yet-elapsed expiry. The API/gate remains authoritative.
      if (data?.qrToken && data.smartId === smartId && Number.isFinite(issued) &&
          Number.isFinite(expiry) && expiry > issued && expiry > checkedAt) {
        setQrData(data);
        setPhase("ready");
      } else {
        setPhase("unavailable");
      }
    } catch {
      if (version === state.version) setPhase("unavailable");
    } finally {
      if (version === state.version) state.inFlight = false;
    }
  }, [enabled, smartId]);

  useEffect(() => {
    const state = lifecycle.current;
    if (enabled) void fetchFreshQr();
    return () => {
      state.version++;
      state.inFlight = false;
      if (state.copyTimer !== null) window.clearTimeout(state.copyTimer);
    };
  }, [enabled, fetchFreshQr]);

  useEffect(() => {
    if (!qrData) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [qrData]);

  const expiry = qrData ? Date.parse(qrData.expiresAt) : NaN;
  const secondsLeft = Math.max(0, Math.ceil((expiry - now) / 1000));
  const visibleToken = enabled && qrData?.smartId === smartId &&
    Number.isFinite(expiry) && expiry > now && phase === "ready" ? qrData.qrToken : null;
  const loading = phase === "loading";
  useEffect(() => {
    if (enabled && qrData && phase === "ready" && Number.isFinite(expiry) && expiry <= now) {
      void fetchFreshQr();
    }
  }, [enabled, qrData, phase, expiry, now, fetchFreshQr]);

  async function handleCopyQr() {
    const state = lifecycle.current;
    if (!visibleToken || state.inFlight || expiry <= Date.now()) return;
    const version = state.version;
    try {
      await navigator.clipboard.writeText(visibleToken);
      if (version !== state.version || expiry <= Date.now()) return;
      setCopied(true);
      if (state.copyTimer !== null) window.clearTimeout(state.copyTimer);
      state.copyTimer = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      if (version === state.version) setCopied(false);
    }
  }

  const message = !enabled
    ? "Chưa xác nhận tài khoản để hiển thị mã."
    : loading ? "Đang tải mã..."
      : phase === "unavailable" ? "Chưa nhận được mã hiện hành. Vui lòng làm mới."
        : "Chưa có mã hiện hành.";

  return (
    <section aria-label="Mã SmartPass tài khoản" className="flex min-w-0 flex-col items-center gap-3 rounded-2xl border border-border-default bg-surface p-5 text-center shadow-sm">
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 text-label-sm">
        <span className="min-w-0 break-all rounded-sm bg-yellow-tint px-2 py-1 font-label text-on-yellow-tint">
          Mã tài khoản: {enabled ? smartId : "Chưa xác nhận"}
        </span>
        <span className="rounded-sm bg-surface-bg px-2 py-1 font-mono font-semibold text-text-secondary">
          {visibleToken ? `Còn ${secondsLeft}s theo hạn đã cấp` : loading ? "Đang tải mã" : "Chưa có mã hiện hành"}
        </span>
      </div>
      <div className="relative flex h-52 w-52 max-w-full items-center justify-center rounded-xl border-2 border-primary-navy bg-white p-2">
        {visibleToken && qrData ? (
          <RealQrCode key={qrData.issuedAt + ":" + qrData.expiresAt} value={visibleToken} size={192} alt="Mã QR SmartPass của tài khoản" />
        ) : (
          <p className="px-2 text-body-sm text-text-secondary">{message}</p>
        )}
      </div>
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-surface-bg px-3 py-2">
        <div className="min-w-0 flex-1 text-left">
          <div className="text-[0.6875rem] text-text-secondary">Mã QR động của tài khoản</div>
          <p className="text-body-sm text-text-secondary">
            {visibleToken ? "Chưa xác nhận trạng thái sử dụng tại cổng." : message}
          </p>
        </div>
        <button type="button" disabled={!visibleToken} onClick={handleCopyQr}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-text-main hover:bg-surface-subtle disabled:opacity-50">
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{copied && visibleToken ? "Đã chép" : "Sao chép"}</span>
        </button>
      </div>
      <button type="button" disabled={!enabled || loading} onClick={() => void fetchFreshQr()}
        className="flex min-h-[44px] items-center gap-2 rounded-lg border border-border-strong bg-surface-bg px-4 py-2 font-label text-label-sm disabled:opacity-50">
        <RefreshCw className={`h-4 w-4 text-action-blue ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
        <span>{loading ? "Đang làm mới..." : "Làm mới mã QR"}</span>
      </button>
      <p className="text-body-sm text-text-secondary">
        Mã động dùng một lần, theo hạn đã cấp. Mã SmartPass thuộc tài khoản, không xác nhận một xe cụ thể từ danh sách đăng ký; việc đối chiếu tại cổng do hệ thống xử lý.
      </p>
    </section>
  );
}

function SmartPassSessionTools({
  sessionId,
  parkingNote,
  saveNote,
}: {
  sessionId: string | null;
  parkingNote: string;
  saveNote: ReturnType<typeof useGo>["saveParkingNoteLive"];
}) {
  const [noteInput, setNoteInput] = useState(parkingNote);
  const [noteStatus, setNoteStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    setNoteInput(parkingNote);
  }, [parkingNote]);

  async function handleSaveNote(e: FormEvent) {
    e.preventDefault();
    if (!sessionId) return;
    const res = await saveNote(noteInput);
    if (mounted.current) setNoteStatus({ ok: res.ok, text: res.message });
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={handleSaveNote} className="flex flex-col gap-2 rounded-lg bg-surface-bg p-3">
        <label className="font-label text-label-sm text-text-main">
          Ghi nhớ vị trí đỗ (tự ghi chú)
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            aria-label="Ghi chú vị trí đỗ xe"
            disabled={!sessionId}
            value={sessionId ? noteInput : ""}
            onChange={(e) => {
              setNoteInput(e.target.value);
              setNoteStatus(null);
            }}
            className="min-h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-3 text-body-sm"
          />
          <button
            type="submit"
            disabled={!sessionId}
            className="min-h-[44px] shrink-0 rounded-md bg-primary-navy px-3 font-label text-label-sm text-on-primary-navy disabled:opacity-50"
          >
            Lưu
          </button>
        </div>
        <div className="flex items-center justify-between text-label-sm text-text-secondary">
          <span>{sessionId ? "Ghi chú vị trí giúp tìm xe nhanh trong hầm gửi" : "Chỉ lưu ghi chú khi có phiên gửi đã tải."}</span>
          {sessionId && noteStatus ? (
            <span className={`font-label ${noteStatus.ok ? "text-success" : "text-error"}`}>
              {noteStatus.text}
            </span>
          ) : null}
        </div>
      </form>

      {sessionId ? (
        <LiveCameraScanner
          title="Chụp ảnh vị trí đỗ xe (Find My Car)"
          openButtonLabel="Mở Camera chụp vị trí"
          enableQrScan={false}
          compact
        />
      ) : null}

    </div>
  );
}

export default function GoSmartPassPage() {
  const {
    backendConnected,
    userFullName,
    userSmartId,
    sessionPaid,
    sessionPricingFreshness,
    activeSession,
    sessionHistory,
    vehicles,
    parkingNote,
    saveParkingNoteLive,
    issueSmartPassQrLive,
  } = useGo();

  // A connection alone does not prove that dashboard data has arrived.
  const hasDashboard = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  const displayedSession = hasDashboard ? activeSession : null;
  const hasException = hasDashboard && !displayedSession && sessionHistory.some((s) => s.status === "EXCEPTION");
  const displayedFee = readSessionFee(displayedSession?.fee, displayedSession?.pricingStatus, sessionPricingFreshness);
  const paid = Boolean(displayedSession && sessionPaid && displayedFee.kind === "known");
  const awaitingPayment = displayedSession?.status === "AWAITING_PAYMENT";
  const journeyStatus = !hasDashboard
    ? "Chưa xác nhận phiên gửi"
    : !displayedSession
      ? hasException ? "Có phiên ngoại lệ trong dữ liệu đã tải" : "Không có phiên gửi đang hoạt động trong dữ liệu đã tải"
      : displayedFee.kind !== "known"
        ? displayedFee.label
        : paid
          ? "Đã thanh toán • Chờ ra cổng"
          : awaitingPayment
            ? "Chờ thanh toán"
            : "Đang gửi xe";
  const displayedVehicle = displayedSession ?? (hasDashboard ? vehicles[0] : undefined);
  const primaryPlate = displayedVehicle?.plate ?? "Chưa có thông tin xe";
  const primaryType =
    displayedVehicle?.vehicleType === "CAR"
      ? "Ô tô"
      : displayedVehicle?.vehicleType === "EBIKE"
        ? "Xe điện"
        : displayedVehicle?.vehicleType === "MOTORBIKE"
          ? "Xe máy"
          : null;

  return (
    <GoShell
      headerTitle="SmartPass hành trình"
      headerSubtitle={`${userFullName} • ${userSmartId}`}
      headerRight={
        <Link
          href="#journey-history"
          className="rounded-md bg-primary-navy-hover px-3 py-2 font-label text-label-sm"
        >
          Lịch sử
        </Link>
      }
    >
      <section aria-label="Trạng thái hành trình" className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-3">
        <span className="font-label text-label-sm text-text-secondary">Trạng thái hành trình</span>
        <div role="status" className="flex flex-col gap-1">
          <span className={`self-start rounded-md px-2 py-1 font-label text-label-md ${
            paid
              ? "bg-success-bg text-on-success-bg"
              : displayedSession
                ? "bg-action-tint text-on-action-tint"
                : "bg-surface-bg text-text-main"
          }`}>
            {journeyStatus}
          </span>
          <p className="text-body-sm text-text-secondary">
            {hasDashboard
              ? "Dữ liệu tải gần nhất (tối đa 20 phiên) • chưa xác nhận cập nhật trực tiếp."
              : "Chưa nhận được dữ liệu hành trình. Vui lòng chờ hoặc tải lại trang."}
          </p>
        </div>
        {hasDashboard ? (
          <div className="flex flex-wrap gap-2">
            {displayedSession && displayedFee.kind !== "known" ? (
              <span role="status" className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-default px-4 font-label text-label-sm text-text-secondary">
                {displayedFee.kind === "pending" ? "Chờ tính phí" : "Chưa xác nhận phí"}
              </span>
            ) : (
              <Link
                href={displayedSession ? (paid ? `/receipt?sessionId=${encodeURIComponent(displayedSession.id)}` : "/payment") : hasException ? "/profile?tab=SUPPORT" : "/discover"}
                className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-action-blue px-4 font-label text-label-md text-on-action-blue"
              >
                {displayedSession ? (paid ? "Biên nhận" : "Thanh toán") : hasException ? "Xem hỗ trợ" : "Tìm bãi"}
              </Link>
            )}
            <Link
              href="/booking"
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-border-strong px-3 font-label text-label-sm text-text-main"
            >
              <Sparkles className="h-4 w-4 text-warning-text" aria-hidden="true" />
              Đặt chỗ
            </Link>
          </div>
        ) : null}
      </section>

      {walkInEntryUiEnabled && <Link href="/smartpass/entry" className="block rounded-xl border border-border-strong bg-surface p-4 font-semibold text-action-blue">QR vào bãi (không phải mã ra bãi) →</Link>}
      <SmartPassQrCard
        key={hasDashboard ? `connected:${userSmartId}` : "unconfirmed"}
        enabled={hasDashboard}
        smartId={userSmartId}
        issue={issueSmartPassQrLive}
      />

      {/* Active Session & Find My Car */}
      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="font-title text-card-title text-text-main">
              {displayedSession
                ? `Phiên đang gửi #${displayedSession.shortCode}`
                : hasDashboard ? hasException ? "Phiên ngoại lệ cần đối chiếu" : "Không có phiên gửi đang hoạt động trong dữ liệu đã tải" : "Thông tin phiên gửi chưa xác nhận"}
            </h2>
            <p className="text-body-sm text-text-secondary">
              {displayedSession
                ? `${displayedSession.lotName} • Vào lúc ${displayedSession.entryTime}`
                : hasDashboard
                  ? hasException ? "Có ngoại lệ trong lịch sử tải gần nhất; chưa xác nhận phiên mở." : "Trong tối đa 20 phiên tải gần nhất chưa thấy phiên gửi mở."
                  : "Chưa thể xác nhận phí hoặc thông tin vị trí đỗ."}
            </p>
          </div>
          {displayedSession ? (
            <div className="min-w-0 text-right">
              <span className="block text-xs text-text-secondary">Phí đã ghi nhận</span>
              <span className="break-words font-mono text-mono-lg tabular-nums text-action-blue">
                {displayedFee.kind === "known" ? formatVnd(displayedFee.amount) : displayedFee.label}
              </span>
            </div>
          ) : null}
        </div>

        {displayedVehicle ? (
          <p className="text-body-sm text-text-secondary">
            {displayedSession ? "Xe trong phiên tải gần nhất" : "Xe đầu danh sách đăng ký (không phải xác nhận xe của mã)"}: {primaryPlate}{primaryType ? ` • ${primaryType}` : ""}
          </p>
        ) : null}
        {/* Reset the full local note/photo pane before a different account or session is painted. */}
        <SmartPassSessionTools
          key={JSON.stringify([hasDashboard ? userSmartId : null, displayedSession?.id ?? null])}
          sessionId={displayedSession?.id ?? null}
          parkingNote={displayedSession ? parkingNote : ""}
          saveNote={saveParkingNoteLive}
        />

      </section>

      <div className="grid grid-cols-2 gap-3">
        <Link
          href="/profile?tab=SUPPORT"
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-border-default bg-surface px-3 font-label text-label-sm"
        >
          <UserCheck className="h-4 w-4 text-primary-navy" aria-hidden="true" />
          <span>Hỗ trợ cổng</span>
        </Link>
        <Link
          href="/offline-voucher"
          className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-border-default bg-surface px-3 font-label text-label-sm"
        >
          <WifiOff className="h-4 w-4 text-warning-text" aria-hidden="true" />
          <span>Phiếu ra Offline</span>
        </Link>
      </div>

      {/* Session Journey History — SRS U11/U29 */}
      <section id="journey-history" className="scroll-mt-4 flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Lịch sử hành trình gửi xe{hasDashboard ? ` (${sessionHistory.length} đã tải)` : ""}</h2>
        {hasDashboard && sessionPricingFreshness !== "ready" && (
          <p role="status" className="text-body-sm text-text-secondary">Dữ liệu cũ, chưa xác nhận cập nhật. Chỉ tham khảo.</p>
        )}
        {!hasDashboard ? (
          <p className="text-body-sm text-text-secondary">Chưa nhận được dữ liệu lịch sử.</p>
        ) : sessionHistory.length === 0 ? (
          <p className="text-body-sm text-text-secondary">Chưa có lịch sử trong dữ liệu đã tải.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {sessionHistory.slice(0, 8).map((s) => {
              const fee = readSessionFee(s.totalFee, s.pricingStatus);
              const inconsistentPaid = fee.kind === "pending" && (s.status === "PAID" || s.status === "COMPLETED");
              return (
              <div key={s.id} className="flex items-start justify-between gap-2 rounded-lg bg-surface-bg p-3 text-xs">
                <div>
                  <div className="font-semibold text-primary-navy">{s.lotName}</div>
                  <div className="font-mono text-text-secondary">
                    {s.plate} • Vào {formatShortVnTime(s.entryAt)}
                    {s.exitAt ? ` → Ra ${formatShortVnTime(s.exitAt)}` : ""}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusBadge
                    tone={
                      inconsistentPaid ? "warning" : s.status === "COMPLETED" || s.status === "PAID"
                        ? "success"
                        : s.status === "ACTIVE"
                          ? "info"
                          : "neutral"
                    }
                  >
                    {inconsistentPaid ? "Chưa xác nhận" : s.status === "COMPLETED"
                      ? "Hoàn tất"
                      : s.status === "PAID"
                        ? "Đã trả"
                        : s.status === "ACTIVE"
                          ? "Đang gửi"
                          : s.status}
                  </StatusBadge>
                  <span className="font-mono font-semibold text-text-main">{fee.kind === "known" ? formatVnd(fee.amount) : fee.label}</span>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </section>
    </GoShell>
  );
}
