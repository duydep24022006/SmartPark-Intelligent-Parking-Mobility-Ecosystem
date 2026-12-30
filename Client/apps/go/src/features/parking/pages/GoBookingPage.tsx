"use client";

// SRS Traceability: U18-U24 (Booking, Capacity Hold & Cancellation)
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { AlertBanner, StatusBadge, formatShortVnTime } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";

const RES_STATUS_VI: Record<string, { label: string; tone: "success" | "warning" | "error" | "neutral" }> = {
  CONFIRMED: { label: "Đang giữ suất", tone: "success" },
  PENDING: { label: "Chờ xác nhận", tone: "warning" },
  CHECKED_IN: { label: "Đã vào bãi", tone: "neutral" },
  CANCELLED: { label: "Đã hủy", tone: "error" },
  EXPIRED: { label: "Hết hạn", tone: "neutral" },
  NO_SHOW: { label: "Không đến", tone: "error" },
};

function GoBookingContent() {
  const searchParams = useSearchParams();
  const initialLotId = searchParams.get("lotId") ?? "";
  const { publicLots, publicLotsStatus, reloadPublicLots, refreshExtrasLive, vehicles, reservations, createReservationLive, cancelReservationLive } = useGo();
  const [selectedLotId, setSelectedLotId] = useState(initialLotId);
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [timeSlot, setTimeSlot] = useState("30");
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [result, setResult] = useState<{ tone: "success" | "error"; title: string; text: string } | null>(null);

  useEffect(() => {
    if (!selectedLotId && publicLots[0]) setSelectedLotId(publicLots[0].id);
  }, [publicLots, selectedLotId]);

  useEffect(() => {
    if (vehicles.length > 0 && !vehicles.some((v) => v.id === selectedVehicleId)) {
      setSelectedVehicleId(vehicles[0]!.id);
    }
  }, [vehicles, selectedVehicleId]);

  const type = vehicles.find((v) => v.id === selectedVehicleId)?.vehicleType;
  const vehicleLabel = type === "CAR" ? "ô tô" : type === "MOTORBIKE" ? "xe máy" : "xe đã chọn";
  function available(lot?: (typeof publicLots)[number]) {
    if (type === "CAR") return lot?.carAvailable;
    if (type === "MOTORBIKE") return lot?.motorbikeAvailable;
    return undefined;
  }
  const selectedLot = publicLots.find((lot) => lot.id === selectedLotId);
  const spaces = available(selectedLot);
  const disabled = submitting || !selectedLotId || !selectedLot || !type || (type !== "EBIKE" && (spaces == null || spaces <= 0)) || publicLotsStatus !== "ready";
  const [now, setNow] = useState<number | null>(null);
  const refreshed = useRef(new Set<string>());
  useEffect(() => {
    const active = reservations.filter((r) => r.status === "CONFIRMED");
    if (!active.length) return;
    function tick() {
      const time = Date.now();
      setNow(time);
      const due = active.filter((r) => Date.parse(r.holdUntil) <= time && !refreshed.current.has(r.id));
      if (due.length) {
        due.forEach((r) => refreshed.current.add(r.id));
        void refreshExtrasLive();
      }
    }
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [reservations, refreshExtrasLive]);

  async function handleBook(e: FormEvent) {
    e.preventDefault();
    if (disabled) return;
    setSubmitting(true);
    setResult(null);
    const res = await createReservationLive(selectedLotId, Number(timeSlot), selectedVehicleId || undefined);
    setSubmitting(false);
    if (!res.ok) {
      setResult({ tone: "error", title: "Không thể giữ suất", text: res.message + " Kiểm tra suất đang giữ hoặc chọn bãi khác." });
      void refreshExtrasLive();
      return;
    }
    const lotLabel = publicLots.find((l) => l.id === selectedLotId)?.name ?? "Bãi đã chọn";
    setResult({
      tone: "success",
      title: "Đã giữ suất thành công",
      text: `${lotLabel} · Dự kiến vào sau ${timeSlot} phút. Xem giờ hẹn và hạn giữ suất bên dưới.`,
    });
  }

  async function handleCancel(reservationId: string) {
    setCancellingId(reservationId);
    const res = await cancelReservationLive(reservationId);
    setCancellingId(null);
    if (!res.ok) void refreshExtrasLive();
    setResult({
      tone: res.ok ? "success" : "error",
      title: res.ok ? "Đã hủy đặt chỗ" : "Không thể hủy đặt chỗ",
      text: res.message,
    });
  }

  return (
    <GoShell
      headerTitle="Đặt chỗ giữ suất"
      headerSubtitle="Suất hết hạn 30 phút sau giờ hẹn nếu chưa vào bãi"
      backHref="/discover"
      showBottomNav={false}
    >
      {result ? (
        <AlertBanner tone={result.tone} title={result.title}>
          {result.text}
        </AlertBanner>
      ) : null}

      <form
        onSubmit={handleBook}
        className="flex flex-col gap-4 rounded-2xl border border-border-default bg-surface p-5"
      >
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">Bãi gửi xe</span>
          <select
            value={selectedLot?.id ?? ""}
            onChange={(e) => { setSelectedLotId(e.target.value); setResult(null); }}
            className="min-h-[48px] rounded-lg border border-border-strong bg-surface px-3"
          >
            {!selectedLot && publicLots.length > 0 && <option value="" disabled>Chọn bãi xe</option>}
            {publicLots.length > 0 ? (
              publicLots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}{available(l) != null ? ` · ${available(l)} chỗ ${vehicleLabel}` : ""}
                </option>
              ))
            ) : (
              <option value="">{publicLotsStatus === "loading" ? "Đang tải bãi xe…" : "Chưa có bãi khả dụng"}</option>
            )}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">Phương tiện giữ suất</span>
          <select
            value={selectedVehicleId}
            onChange={(e) => { setSelectedVehicleId(e.target.value); setResult(null); }}
            className="min-h-[48px] rounded-lg border border-border-strong bg-surface px-3"
          >
            {vehicles.length > 0 ? (
              vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plate} ({v.vehicleType === "CAR" ? "Ô tô" : v.vehicleType === "EBIKE" ? "Xe điện" : "Xe máy"})
                </option>
              ))
            ) : (
              <option value="">Chưa có phương tiện đăng ký</option>
            )}
          </select>
        </label>

        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-semibold">Giờ dự kiến vào cổng</span>
          <select
            value={timeSlot}
            onChange={(e) => setTimeSlot(e.target.value)}
            className="min-h-[48px] rounded-lg border border-border-strong bg-surface px-3"
          >
            <option value="30">Sau 30 phút</option>
            <option value="60">Sau 1 giờ</option>
            <option value="120">Sau 2 giờ</option>
          </select>
        </label>

        <div aria-live="polite" className="text-sm font-semibold">
          {publicLotsStatus === "error" ? "Không tải được bãi xe." : !type ? "Chọn xe đã đăng ký để đặt chỗ."
            : !selectedLot ? "Chọn bãi xe khả dụng để đặt chỗ."
            : spaces === 0 ? `Hết chỗ ${vehicleLabel}. Đổi bãi hoặc chọn xe khác.`
            : type === "EBIKE" ? "Bãi sẽ kiểm tra chỗ cho xe này khi xác nhận."
            : spaces == null ? "Chưa có thông tin số chỗ. Hãy cập nhật chỗ."
            : `Còn ${spaces} chỗ ${vehicleLabel} tại lần cập nhật gần nhất.`}
          <button type="button" disabled={publicLotsStatus === "loading"} className="ml-2 min-h-10 text-action-blue underline"
            onClick={() => void reloadPublicLots()}>Cập nhật chỗ</button>
        </div>
        <button
          type="submit"
          disabled={disabled}
          className="min-h-[52px] rounded-xl bg-action-blue font-title text-card-title text-on-action-blue disabled:opacity-50"
        >
          {submitting ? "Đang giữ suất..." : "Xác nhận giữ suất"}
        </button>
      </form>

      <section className="flex flex-col gap-3 rounded-2xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Lịch sử đặt chỗ của bạn ({reservations.length})</h2>
        {reservations.length === 0 ? (
          <p className="text-body-sm text-text-secondary">Bạn chưa có đặt chỗ nào.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {reservations.map((r) => {
              const meta = RES_STATUS_VI[r.status] ?? { label: r.status, tone: "neutral" as const };
              const seconds = now === null ? null : Math.ceil((Date.parse(r.holdUntil) - now) / 1000);
              const canCancel = r.status === "CONFIRMED" || r.status === "PENDING";
              return (
                <div key={r.id} className="flex flex-col gap-2 rounded-xl bg-surface-bg p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-text-main">{r.lotName}</div>
                      <div className="font-mono text-xs text-text-secondary">
                        {r.plate} • Dự kiến: {formatShortVnTime(r.arrivalAt)}
                      </div>
                      <div className="text-xs text-text-secondary">
                        Hạn giữ suất: {formatShortVnTime(r.holdUntil)}
                        {r.status === "CONFIRMED" && seconds !== null && (
                          seconds > 0 ? <p>Ước tính còn {Math.floor(seconds / 60)} phút {seconds % 60} giây</p>
                            : <button type="button" className="block min-h-10 text-action-blue underline"
                                onClick={() => void refreshExtrasLive()}>Kiểm tra lại trạng thái</button>
                        )}
                        {(r.status === "EXPIRED" || r.status === "NO_SHOW") && <p>Suất đã được trả lại. Bạn có thể đặt lại.</p>}
                      </div>
                    </div>
                    <StatusBadge tone={meta.tone}>{r.status === "CONFIRMED" && seconds !== null && seconds <= 0 ? "Cần cập nhật" : meta.label}</StatusBadge>
                  </div>
                  {canCancel ? (
                    <button
                      type="button"
                      disabled={cancellingId === r.id}
                      onClick={() => void handleCancel(r.id)}
                      className="min-h-[40px] rounded-lg border border-error/50 bg-surface px-3 text-xs font-semibold text-error hover:bg-error-bg disabled:opacity-50"
                    >
                      {cancellingId === r.id ? "Đang hủy..." : "Hủy đặt chỗ & trả suất"}
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </GoShell>
  );
}

export default function GoBookingPage() {
  return (
    <Suspense fallback={null}>
      <GoBookingContent />
    </Suspense>
  );
}
