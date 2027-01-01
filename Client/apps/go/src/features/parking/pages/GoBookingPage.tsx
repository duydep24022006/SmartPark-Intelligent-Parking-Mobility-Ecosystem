"use client";

// SRS Traceability: U18-U24 (Booking, Capacity Hold & Cancellation)
import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { AlertBanner } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { BookingArrivalCard } from "../components/BookingArrivalCard";
import { BookingDeadlineReminder, confirmedHoldDeadline } from "../components/BookingDeadlineReminder";
import { ReservationReminderPanel } from "../components/ReservationReminderPanel";

function GoBookingContent() {
  const searchParams = useSearchParams();
  const initialLotId = searchParams.get("lotId") ?? "";
  const { backendConnected, userSmartId, publicLots, publicLotsStatus, reloadPublicLots, refreshExtrasLive, vehicles, reservations, createReservationLive, cancelReservationLive } = useGo();
  // GoContext does not expose reservation read freshness. An authenticated
  // dashboard identity only confirms that a snapshot was received, not current status.
  const hasDashboard = backendConnected && Boolean(userSmartId && userSmartId !== "—");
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
    if (!hasDashboard) return;
    const active = reservations.filter((r) => r.status === "CONFIRMED");
    if (!active.length) return;
    function tick() {
      const time = Date.now();
      setNow(time);
      const due = active.flatMap((r) => {
        const hold = confirmedHoldDeadline(r);
        const key = `${r.id}:${hold}`;
        return hold !== null && hold <= time && !refreshed.current.has(key) ? [key] : [];
      });
      if (due.length) {
        due.forEach((key) => refreshed.current.add(key));
        void refreshExtrasLive();
      }
    }
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [hasDashboard, reservations, refreshExtrasLive]);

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
      headerSubtitle="Theo dõi giờ hẹn và hạn giữ suất do hệ thống cung cấp"
      backHref="/discover"
      showBottomNav={false}
    >
      {result ? (
        <AlertBanner tone={result.tone} title={result.title}>
          {result.text}
        </AlertBanner>
      ) : null}

      <BookingDeadlineReminder reservations={hasDashboard ? reservations : []} now={now} />
      <ReservationReminderPanel />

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
          <span id="booking-vehicle-label" className="font-semibold">Phương tiện giữ suất</span>
          <select
            value={selectedVehicleId}
            aria-labelledby="booking-vehicle-label"
            aria-describedby="booking-vehicle-snapshot"
            onChange={(e) => { setSelectedVehicleId(e.target.value); setResult(null); }}
            className="min-h-[48px] rounded-lg border border-border-strong bg-surface px-3"
          >
            {hasDashboard && vehicles.length > 0 ? (
              vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plate} ({v.vehicleType === "CAR" ? "Ô tô" : v.vehicleType === "EBIKE" ? "Xe điện" : "Xe máy"})
                </option>
              ))
            ) : (
              <option value="">{hasDashboard ? "Chưa có phương tiện đăng ký" : "Chưa xác nhận phương tiện"}</option>
            )}
          </select>
          <span id="booking-vehicle-snapshot" className="text-xs text-text-secondary" role="status">
            {hasDashboard
              ? "Dữ liệu phương tiện đã tải gần nhất, chưa xác nhận cập nhật trực tiếp."
              : "Chưa xác nhận danh sách phương tiện. Vui lòng chờ hoặc cập nhật lại."}
          </span>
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
          disabled={!hasDashboard || disabled}
          className="min-h-[52px] rounded-xl bg-action-blue font-title text-card-title text-on-action-blue disabled:opacity-50"
        >
          {submitting ? "Đang giữ suất..." : "Xác nhận giữ suất"}
        </button>
      </form>

      <section className="flex flex-col gap-3 rounded-2xl border border-border-default bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-title text-card-title">Lịch sử đặt chỗ của bạn{hasDashboard ? ` (${reservations.length})` : ""}</h2>
          <button type="button" className="min-h-[44px] text-sm font-semibold text-action-blue underline"
            onClick={() => void refreshExtrasLive()}>Cập nhật đặt chỗ</button>
        </div>
        {hasDashboard && (
          <p className="text-body-sm text-text-secondary">
            Dữ liệu đặt chỗ đã tải gần nhất, chưa xác nhận cập nhật trực tiếp. Kiểm tra lại trước khi đến bãi.
          </p>
        )}
        {!hasDashboard ? (
          <p className="text-body-sm text-text-secondary">Chưa xác nhận thông tin đặt chỗ. Vui lòng chờ hoặc cập nhật lại.</p>
        ) : reservations.length === 0 ? (
          <p className="text-body-sm text-text-secondary">Chưa thấy đặt chỗ trong dữ liệu đã tải.</p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {reservations.map((r) => (
              <BookingArrivalCard
                key={r.id}
                reservation={r}
                lot={publicLots.find((l) => l.id === r.lotId)}
                lotsStatus={publicLotsStatus}
                now={now}
                cancelling={cancellingId === r.id}
                onRefresh={() => void refreshExtrasLive()}
                onCancel={() => void handleCancel(r.id)}
              />
            ))}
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
