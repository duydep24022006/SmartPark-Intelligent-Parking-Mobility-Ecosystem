// U18 / FR-M2-06: display server-supplied reservation timing and the matching public lot.
import { Navigation } from "lucide-react";
import {
  buildGoogleMapsDirectionsUrl,
  formatShortVnTime,
  hasCoordinates,
  StatusBadge,
  type LiveGoDashboard,
  type LiveLotSummary,
} from "@smartpark/ui";

const RES_STATUS_VI: Record<string, { label: string; tone: "success" | "warning" | "error" | "neutral" }> = {
  CONFIRMED: { label: "Đã xác nhận", tone: "success" },
  PENDING: { label: "Chờ xác nhận", tone: "warning" },
  CHECKED_IN: { label: "Đã vào bãi", tone: "neutral" },
  CANCELLED: { label: "Đã hủy", tone: "error" },
  EXPIRED: { label: "Hết hạn", tone: "neutral" },
  NO_SHOW: { label: "Không đến", tone: "error" },
};

type Reservation = LiveGoDashboard["reservations"][number];

function parsedTime(value: string): number | null {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function displayTime(value: string, parsed: number | null): string {
  return parsed === null ? "Chưa xác nhận" : formatShortVnTime(value);
}

export function BookingArrivalCard({
  reservation,
  lot,
  lotsStatus,
  now,
  cancelling,
  onRefresh,
  onCancel,
}: {
  reservation: Reservation;
  lot: LiveLotSummary | undefined;
  lotsStatus: "loading" | "ready" | "error";
  now: number | null;
  cancelling: boolean;
  onRefresh: () => void;
  onCancel: () => void;
}) {
  const r = reservation;
  const confirmed = r.status === "CONFIRMED";
  const canCancel = confirmed || r.status === "PENDING";
  const arrival = parsedTime(r.arrivalAt);
  const hold = parsedTime(r.holdUntil);
  const validTimes = arrival !== null && hold !== null && hold >= arrival;
  const seconds = validTimes && now !== null ? Math.ceil((hold - now) / 1000) : null;
  const upcoming = confirmed && seconds !== null && seconds > 0;
  const statusMeta = Object.hasOwn(RES_STATUS_VI, r.status) ? RES_STATUS_VI[r.status] : undefined;
  const meta = confirmed && !upcoming
    ? { label: "Cần cập nhật", tone: "warning" as const }
    : statusMeta ?? { label: "Chưa rõ trạng thái", tone: "neutral" as const };
  // Use only the matching public lot in a successful read, never the selected
  // form lot, stale coordinates, GPS fallback, or any inferred gate location.
  const currentLot = lotsStatus === "ready" && lot?.id === r.lotId ? lot : undefined;
  const vehicleType = r.vehicleType === "CAR" ? "Ô tô" : r.vehicleType === "MOTORBIKE" ? "Xe máy" : r.vehicleType === "EBIKE" ? "Xe điện" : "Chưa rõ loại xe";

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-surface-bg p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-36 break-words">
          <div className="font-semibold text-text-main">{r.lotName || "Chưa xác nhận tên bãi"}</div>
          <div className="font-mono text-xs text-text-secondary">
            {r.plate || "Chưa xác nhận biển số"} • {vehicleType}
          </div>
          <div className="text-xs text-text-secondary">
            <p>Dự kiến: {displayTime(r.arrivalAt, arrival)}</p>
            <p>Hạn giữ suất: {displayTime(r.holdUntil, hold)}</p>
            {confirmed && (
              upcoming
                ? <p>Ước tính còn {Math.floor(seconds / 60)} phút {seconds % 60} giây</p>
                : <div>
                    {!validTimes && <p>Chưa xác nhận được thời hạn giữ suất.</p>}
                    <button type="button" className="min-h-[44px] text-action-blue underline" onClick={onRefresh}>Kiểm tra lại trạng thái</button>
                  </div>
            )}
            {(r.status === "EXPIRED" || r.status === "NO_SHOW") && <p>Suất đã được trả lại. Bạn có thể đặt lại.</p>}
          </div>
        </div>
        <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
      </div>

      {upcoming && (
        lotsStatus !== "ready" ? (
          <p className="text-body-sm text-text-secondary">Chưa xác nhận được vị trí bãi. Hãy cập nhật chỗ ở trên.</p>
        ) : currentLot && hasCoordinates(currentLot) ? (
          <div className="flex min-w-0 flex-col gap-1.5">
            {currentLot.address && <p className="break-words text-body-sm text-text-secondary">{currentLot.address}</p>}
            <a href={buildGoogleMapsDirectionsUrl(currentLot.latitude, currentLot.longitude)}
              target="_blank" rel="noopener noreferrer"
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-action-blue/40 bg-action-blue/5 px-3 text-xs font-semibold text-action-blue">
              <Navigation className="h-4 w-4" aria-hidden="true" /> Chỉ đường đến bãi
            </a>
            <p className="text-xs text-text-secondary">Vị trí bãi theo danh sách đã tải, chưa xác nhận cổng vào cụ thể.</p>
          </div>
        ) : <p className="text-body-sm text-text-secondary">Chưa có tọa độ hợp lệ cho bãi này trong danh sách đã tải.</p>
      )}

      {canCancel && (
        <button type="button" disabled={cancelling} onClick={onCancel}
          className="min-h-[44px] rounded-lg border border-error/50 bg-surface px-3 text-xs font-semibold text-error hover:bg-error-bg disabled:opacity-50">
          {cancelling ? "Đang hủy..." : "Hủy đặt chỗ & trả suất"}
        </button>
      )}
    </div>
  );
}
