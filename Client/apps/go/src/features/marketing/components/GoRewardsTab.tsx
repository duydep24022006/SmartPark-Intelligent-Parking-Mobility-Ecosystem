"use client";

import { Award, Bell } from "lucide-react";
import { StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";
import { ReservationReminderPanel } from "@/features/parking/components/ReservationReminderPanel";

export function GoRewardsTab({
  onNotice,
}: {
  onNotice: (notice: { tone: "success" | "error"; text: string }) => void;
}) {
  const { loyaltyOverview, loyaltyStatus, notifications, notificationsStatus, markNotificationReadLive } = useGo();
  const loyalty = loyaltyStatus === "ready" ? loyaltyOverview : null;

  async function handleMarkRead(id: string) {
    const res = await markNotificationReadLive(id);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  return (
    <>
      <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-brand-yellow" aria-hidden="true" />
            <h2 className="font-title text-card-title">Hạng thành viên SmartPark</h2>
          </div>
          {loyalty ? <StatusBadge tone="info">{loyalty.tier}</StatusBadge> : null}
        </div>
        {loyalty ? (
          <>
            <div className="grid grid-cols-2 gap-2 text-body-sm">
              <div className="rounded-lg bg-surface-bg p-2.5">
                <div className="text-xs text-text-secondary">Điểm khả dụng</div>
                <div className="font-mono font-semibold text-primary-navy">
                  {loyalty.pointsBalance.toLocaleString("vi-VN")} điểm
                </div>
              </div>
              <div className="rounded-lg bg-surface-bg p-2.5">
                <div className="text-xs text-text-secondary">Tổng tích lũy</div>
                <div className="font-mono font-semibold text-action-blue">
                  {loyalty.lifetimePoints.toLocaleString("vi-VN")} điểm
                </div>
              </div>
            </div>
            {loyalty.activePromotions.length > 0 ? (
              <div className="flex flex-col gap-2 pt-2">
                <div className="text-xs font-semibold text-primary-navy">Ưu đãi đang mở</div>
                {loyalty.activePromotions.map((promo) => (
                  <div key={promo.id} className="rounded-lg border border-border-default p-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <strong className="font-mono text-action-blue">{promo.code}</strong>
                      <StatusBadge tone="success">
                        {promo.discountType === "PERCENT"
                          ? `-${promo.discountValue}%`
                          : `-${formatVnd(promo.discountValue)}`}
                      </StatusBadge>
                    </div>
                    <div className="mt-1 font-medium text-text-main">{promo.title}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : (
          <p role="status" className="text-body-sm text-text-secondary">
            {loyaltyStatus === "loading" ? "Đang tải dữ liệu hạng thành viên…" :
              loyaltyStatus === "error" ? "Không thể tải dữ liệu hạng thành viên." :
                "Chưa xác nhận dữ liệu hạng thành viên."}
          </p>
        )}
      </section>

      <ReservationReminderPanel linkToBooking />
      <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-primary-navy" aria-hidden="true" />
          <h2 className="font-title text-card-title">Thông báo{notificationsStatus === "ready" ? " (" + notifications.length + ")" : ""}</h2>
        </div>
        {notificationsStatus !== "ready" ? (
          <p role="status" className="text-body-sm text-text-secondary">
            {notificationsStatus === "loading" ? "Đang tải thông báo…" :
              notificationsStatus === "error" ? "Không thể tải thông báo." :
                "Chưa xác nhận dữ liệu thông báo."}
          </p>
        ) : notifications.length === 0 ? (
          <p className="text-body-sm text-text-secondary">Chưa có thông báo nào.</p>
        ) : (
          <div className="flex flex-col gap-2">
            {notifications.map((n) => (
              <div key={n.id} className="flex items-start justify-between gap-2 rounded-lg bg-surface-bg p-3 text-xs">
                <div>
                  <div className="font-medium text-text-main">{n.body}</div>
                  <div className="mt-1 text-text-secondary">{formatShortVnTime(n.createdAt)}</div>
                </div>
                {n.status === "UNREAD" ? (
                  <button
                    type="button"
                    onClick={() => void handleMarkRead(n.id)}
                    className="shrink-0 rounded-md border border-action-blue px-2 py-1 text-[0.6875rem] font-semibold text-action-blue"
                  >
                    Đã đọc
                  </button>
                ) : (
                  <StatusBadge tone="neutral">Đã đọc</StatusBadge>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
