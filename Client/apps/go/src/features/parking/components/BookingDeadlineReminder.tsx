// V4.3: in-app presentation only. No new reservation policy, push or persisted alert.
import { formatShortVnTime, type LiveGoDashboard } from "@smartpark/ui";

type Reservation = LiveGoDashboard["reservations"][number];

const REMINDER_WINDOW_MS = 10 * 60 * 1000;

export function confirmedHoldDeadline(reservation: Reservation): number | null {
  if (reservation.status !== "CONFIRMED") return null;
  const arrival = typeof reservation.arrivalAt === "string" ? Date.parse(reservation.arrivalAt) : NaN;
  const hold = typeof reservation.holdUntil === "string" ? Date.parse(reservation.holdUntil) : NaN;
  return Number.isFinite(arrival) && Number.isFinite(hold) && hold >= arrival ? hold : null;
}

export function BookingDeadlineReminder({
  reservations,
  now,
}: {
  reservations: Reservation[];
  now: number | null;
}) {
  const due: Reservation[] = [];
  const upcoming: { reservation: Reservation; hold: number }[] = [];
  const seen = new Set<string>();
  if (now !== null) {
    for (const reservation of reservations) {
      const hold = confirmedHoldDeadline(reservation);
      if (hold === null || seen.has(reservation.id)) continue;
      seen.add(reservation.id);
      if (hold <= now) due.push(reservation);
      else if (hold - now <= REMINDER_WINDOW_MS) upcoming.push({ reservation, hold });
    }
  }
  upcoming.sort((a, b) => a.hold - b.hold);
  const next = upcoming[0]?.reservation;
  const show = due.length > 0 || Boolean(next);

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className={show ? "rounded-xl border border-warning/40 bg-surface p-3.5" : "sr-only"}>
      {show && (
        <div className="flex min-w-0 flex-col gap-1.5 text-body-sm text-text-main">
          <h2 className="font-semibold text-warning-text">Nhắc hạn giữ suất</h2>
          {due.length > 0 && (
            <p><strong>Đã đến hạn theo dữ liệu đã tải: {due.length} phiên.</strong> Hệ thống chưa xác nhận trả suất; hãy kiểm tra lại trạng thái trước khi đến bãi.</p>
          )}
          {next && (
            <p className="break-words"><strong>Sắp đến hạn giữ suất: {upcoming.length} phiên.</strong> Gần nhất: {next.lotName || "Chưa xác nhận tên bãi"} · {next.plate || "Chưa xác nhận biển số"} · {formatShortVnTime(next.holdUntil)}.</p>
          )}
          <p className="text-xs text-text-secondary">Chỉ nhắc trong trang này theo dữ liệu đã tải và giờ thiết bị; không xác nhận trạng thái hiện tại.</p>
        </div>
      )}
    </div>
  );
}
