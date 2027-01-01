"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { useGo } from "@/providers/GoContext";
import { readReservationReminderSummary, type ReservationReminderSummary } from "../api/reservation-reminders";

type Loader = ReturnType<typeof useGo>["getReservationRemindersLive"];
type View = {
  owner: string;
  load: Loader;
  reservations: ReturnType<typeof useGo>["reservations"];
  state: "loading" | "error" | "ready";
  result?: ReservationReminderSummary;
};

const localTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short",
});

export function ReservationReminderPanel({ linkToBooking = false }: { linkToBooking?: boolean }) {
  const id = useId();
  const { backendConnected, userSmartId, reservations, getReservationRemindersLive } = useGo();
  const [view, setView] = useState<View | null>(null);
  const request = useRef(0);
  const available = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  // Treat even a same-owner dashboard update or auth-scope replacement as invalidating this snapshot.
  const current = available && view?.owner === userSmartId && view.load === getReservationRemindersLive &&
      view.reservations === reservations ? view : null;

  async function load() {
    if (!available) return;
    const generation = ++request.current;
    const scope = { owner: userSmartId, load: getReservationRemindersLive, reservations } as const;
    setView({ ...scope, state: "loading" });
    try {
      const response = await getReservationRemindersLive(userSmartId);
      if (request.current !== generation) return;
      const result = response.ok ? readReservationReminderSummary(response.data) : null;
      setView(result ? { ...scope, state: "ready", result } : { ...scope, state: "error" });
    } catch {
      if (request.current === generation) setView({ ...scope, state: "error" });
    }
  }

  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border-default bg-surface p-4">
      <h2 id={id} className="font-title text-card-title">Kiểm tra hạn giữ suất với máy chủ</h2>
      <p className="text-xs text-text-secondary">Kiểm tra các suất đã xác nhận còn tối đa 10 phút. Chỉ hiển thị trong ứng dụng, không gửi thông báo khi đóng trang.</p>
      <button type="button" disabled={!available || current?.state === "loading"} onClick={load}
        className="min-h-11 rounded-lg border border-action-blue px-3 text-sm font-semibold text-action-blue disabled:opacity-50">
        {current?.state === "loading" ? "Đang kiểm tra…" : current?.state === "error" ? "Thử lại" : "Kiểm tra hạn giữ suất"}
      </button>
      <div role="status" aria-live="polite" className="text-body-sm text-text-main">
        {!available ? "Chưa xác nhận tài khoản." : current?.state === "error" ? "Không thể kiểm tra hạn giữ suất. Vui lòng thử lại." :
          current?.state === "ready" && current.result ? (
            <div className="flex flex-col gap-1">
              <p className="font-semibold">{current.result.dueCount === 0 ? "Không có suất sắp hết hạn tại thời điểm kiểm tra." :
                `${current.result.dueCount} suất còn tối đa 10 phút tại thời điểm kiểm tra.`}</p>
              {current.result.earliestHoldUntil && <p>Hạn gần nhất: {localTime.format(new Date(current.result.earliestHoldUntil))} (giờ Việt Nam).</p>}
              <p className="text-xs text-text-secondary">Máy chủ kiểm tra lúc {localTime.format(new Date(current.result.checkedAt))}. Trạng thái có thể thay đổi; hãy kiểm tra lại trước khi đến.</p>
            </div>
          ) : current?.state === "loading" ? "Đang lấy dữ liệu máy chủ." : "Chưa kiểm tra hạn giữ suất."}
      </div>
      {linkToBooking && <Link href="/booking" className="min-h-11 flex items-center text-sm font-semibold text-action-blue">Xem đặt chỗ</Link>}
    </section>
  );
}
