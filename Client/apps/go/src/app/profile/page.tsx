"use client";

// SRS Traceability: U30-U41 (Profile, Vehicles, Passes, Residential Bills, Loyalty, Tickets, Notifications, Password)
import { Suspense, useEffect, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Award,
  Bell,
  Building2,
  LogOut,
  MessageSquarePlus,
  Ticket,
} from "lucide-react";
import { AlertBanner, StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/components/GoContext";
import { GoAccountTab } from "@/features/identity/components/GoAccountTab";

type ProfileTab = "ACCOUNT" | "PASSES" | "REWARDS" | "SUPPORT";

function GoProfileContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    userFullName,
    userSmartId,
    vehicles,
    publicLots,
    passesOverview,
    residentialOverview,
    loyaltyOverview,
    tickets,
    notifications,
    purchasePassLive,
    payResidentBillLive,
    createTicketLive,
    markNotificationReadLive,
    logoutGo,
  } = useGo();

  const queryTab = searchParams.get("tab");
  const initialTab: ProfileTab =
    queryTab === "PASSES" || queryTab === "REWARDS" || queryTab === "SUPPORT" ? queryTab : "ACCOUNT";
  const [tab, setTab] = useState<ProfileTab>(initialTab);

  useEffect(() => {
    if (queryTab === "ACCOUNT" || queryTab === "PASSES" || queryTab === "REWARDS" || queryTab === "SUPPORT") {
      setTab(queryTab);
    }
  }, [queryTab]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [ticketLotId, setTicketLotId] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!selectedVehicleId && vehicles.length > 0) {
      setSelectedVehicleId(vehicles[0]!.id);
    }
  }, [vehicles, selectedVehicleId]);

  useEffect(() => {
    if (!selectedPlanId && passesOverview.availablePlans.length > 0) {
      setSelectedPlanId(passesOverview.availablePlans[0]!.id);
    }
  }, [passesOverview.availablePlans, selectedPlanId]);

  async function handlePurchasePass(e: FormEvent) {
    e.preventDefault();
    if (!selectedPlanId || !selectedVehicleId) {
      setNotice({ tone: "error", text: "Vui lòng chọn gói vé tháng và phương tiện phù hợp." });
      return;
    }
    setBusy(true);
    const res = await purchasePassLive(selectedPlanId, selectedVehicleId);
    setBusy(false);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handlePayResidentBill(billId: string) {
    setBusy(true);
    const res = await payResidentBillLive(billId);
    setBusy(false);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    if (ticketSubject.trim().length < 4 || ticketMessage.trim().length < 5) {
      setNotice({ tone: "error", text: "Vui lòng nhập đầy đủ tiêu đề và nội dung yêu cầu hỗ trợ." });
      return;
    }
    setBusy(true);
    const res = await createTicketLive({
      lotId: ticketLotId || undefined,
      subject: ticketSubject.trim(),
      message: ticketMessage.trim(),
    });
    setBusy(false);
    if (res.ok) {
      setTicketSubject("");
      setTicketMessage("");
    }
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleMarkRead(id: string) {
    const res = await markNotificationReadLive(id);
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleLogout() {
    await logoutGo();
    router.push("/login");
  }

  const unreadNotifCount = notifications.filter((n) => n.status === "UNREAD").length;

  return (
    <GoShell headerTitle="Cá nhân & Dịch vụ" headerSubtitle={`${userFullName} • ${userSmartId}`}>
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}

      <div className="grid grid-cols-4 gap-1.5 rounded-xl bg-surface-subtle p-1 text-xs font-semibold">
        {(
          [
            { id: "ACCOUNT", label: "Xe & Hồ sơ" },
            { id: "PASSES", label: "Vé & Cư dân" },
            { id: "REWARDS", label: unreadNotifCount > 0 ? `Ưu đãi (${unreadNotifCount})` : "Ưu đãi" },
            { id: "SUPPORT", label: "Hỗ trợ" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[38px] rounded-lg px-2 transition-colors ${
              tab === item.id
                ? "bg-primary-navy text-white"
                : "text-text-secondary hover:bg-surface"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "ACCOUNT" ? <GoAccountTab onNotice={setNotice} /> : null}

      {tab === "PASSES" ? (
        <>
          <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
            <div className="flex items-center gap-2">
              <Ticket className="h-4 w-4 text-action-blue" aria-hidden="true" />
              <h2 className="font-title text-card-title">
                Vé tháng của tôi ({passesOverview.myPasses.length})
              </h2>
            </div>
            {passesOverview.myPasses.length === 0 ? (
              <p className="text-body-sm text-text-secondary">Bạn chưa kích hoạt gói vé tháng nào.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {passesOverview.myPasses.map((p) => (
                  <div key={p.id} className="rounded-lg bg-surface-bg p-3 text-body-sm">
                    <div className="flex items-center justify-between">
                      <strong className="text-primary-navy">{p.planName}</strong>
                      <StatusBadge tone={p.status === "ACTIVE" ? "success" : "neutral"}>
                        {p.status}
                      </StatusBadge>
                    </div>
                    <div className="mt-1 text-xs text-text-secondary">
                      {p.lotName} • Biển số <span className="font-mono font-semibold">{p.plate}</span>
                    </div>
                    <div className="text-xs text-text-secondary">
                      Hiệu lực tới: {formatShortVnTime(p.validUntil)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {passesOverview.availablePlans.length > 0 ? (
              <form
                onSubmit={handlePurchasePass}
                className="mt-2 flex flex-col gap-2 border-t border-border-default pt-3 text-xs"
              >
                <div className="font-semibold text-primary-navy">Đăng ký mua gói vé tháng bằng ví</div>
                <select
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
                >
                  {passesOverview.availablePlans.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.lotName} — {plan.name} ({formatVnd(plan.price)} / {plan.validDays} ngày)
                    </option>
                  ))}
                </select>
                <select
                  value={selectedVehicleId}
                  onChange={(e) => setSelectedVehicleId(e.target.value)}
                  className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.plate} ({v.vehicleType})
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
                >
                  Mua & kích hoạt vé tháng ngay
                </button>
              </form>
            ) : null}
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary-navy" aria-hidden="true" />
              <h2 className="font-title text-card-title">Hồ sơ cư dân & Hóa đơn định kỳ</h2>
            </div>
            {residentialOverview.units.length === 0 ? (
              <p className="text-body-sm text-text-secondary">Chưa liên kết căn hộ cư dân nào.</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {residentialOverview.units.map((u) => (
                  <div key={u.residentProfileId} className="rounded-lg bg-surface-bg p-2.5 text-xs">
                    <div className="font-semibold text-primary-navy">
                      {u.lotName} • Căn hộ {u.unitCode}
                    </div>
                    <div className="text-text-secondary">
                      Chủ hộ: {u.displayName} ({u.status})
                    </div>
                  </div>
                ))}
              </div>
            )}

            {residentialOverview.bills.length > 0 ? (
              <div className="flex flex-col gap-2 border-t border-border-default pt-2.5">
                {residentialOverview.bills.map((bill) => (
                  <div
                    key={bill.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-surface-bg p-3 text-xs"
                  >
                    <div>
                      <div className="font-semibold text-primary-navy">
                        {bill.lotName} ({bill.plate})
                      </div>
                      <div className="text-text-secondary">
                        Kỳ {bill.periodStart} → {bill.periodEnd}
                      </div>
                      <div className="font-mono font-semibold text-action-blue">
                        {formatVnd(bill.amountVnd)}
                      </div>
                    </div>
                    {bill.status === "OPEN" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePayResidentBill(bill.id)}
                        className="min-h-[36px] rounded-lg bg-action-blue px-3 font-semibold text-white disabled:opacity-50"
                      >
                        Thanh toán
                      </button>
                    ) : (
                      <StatusBadge tone="success">Đã thanh toán</StatusBadge>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
          </section>
        </>
      ) : null}

      {tab === "REWARDS" ? (
        <>
          <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-brand-yellow" aria-hidden="true" />
                <h2 className="font-title text-card-title">Hạng thành viên SmartPark</h2>
              </div>
              <StatusBadge tone="info">{loyaltyOverview?.tier ?? "STANDARD"}</StatusBadge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-body-sm">
              <div className="rounded-lg bg-surface-bg p-2.5">
                <div className="text-xs text-text-secondary">Điểm khả dụng</div>
                <div className="font-mono font-semibold text-primary-navy">
                  {(loyaltyOverview?.pointsBalance ?? 0).toLocaleString("vi-VN")} điểm
                </div>
              </div>
              <div className="rounded-lg bg-surface-bg p-2.5">
                <div className="text-xs text-text-secondary">Tổng tích lũy</div>
                <div className="font-mono font-semibold text-action-blue">
                  {(loyaltyOverview?.lifetimePoints ?? 0).toLocaleString("vi-VN")} điểm
                </div>
              </div>
            </div>
            {loyaltyOverview && loyaltyOverview.activePromotions.length > 0 ? (
              <div className="flex flex-col gap-2 pt-2">
                <div className="text-xs font-semibold text-primary-navy">Ưu đãi đang mở</div>
                {loyaltyOverview.activePromotions.map((promo) => (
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
          </section>

          <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary-navy" aria-hidden="true" />
              <h2 className="font-title text-card-title">Thông báo ({notifications.length})</h2>
            </div>
            {notifications.length === 0 ? (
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
                        className="shrink-0 rounded-md border border-action-blue px-2 py-1 text-[11px] font-semibold text-action-blue"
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
      ) : null}

      {tab === "SUPPORT" ? (
        <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
          <div className="flex items-center gap-2">
            <MessageSquarePlus className="h-4 w-4 text-action-blue" aria-hidden="true" />
            <h2 className="font-title text-card-title">Gửi yêu cầu hỗ trợ & Khiếu nại</h2>
          </div>
          <form onSubmit={handleCreateTicket} className="flex flex-col gap-2">
            <select
              value={ticketLotId}
              onChange={(e) => setTicketLotId(e.target.value)}
              className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
            >
              <option value="">Hỗ trợ chung (toàn nền tảng SmartPark)</option>
              {publicLots.map((lot) => (
                <option key={lot.id} value={lot.id}>
                  {lot.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={ticketSubject}
              onChange={(e) => setTicketSubject(e.target.value)}
              placeholder="Tiêu đề yêu cầu (VD: Kiểm tra phí gửi xe)..."
              className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
            />
            <textarea
              rows={3}
              value={ticketMessage}
              onChange={(e) => setTicketMessage(e.target.value)}
              placeholder="Mô tả chi tiết vấn đề cần SmartPark hỗ trợ..."
              className="rounded-lg border border-border-strong bg-surface p-3 text-sm"
            />
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              Gửi yêu cầu tới SmartPark Control
            </button>
          </form>

          <div className="flex flex-col gap-2 border-t border-border-default pt-3">
            <div className="text-xs font-semibold text-primary-navy">
              Lịch sử yêu cầu của bạn ({tickets.length})
            </div>
            {tickets.length === 0 ? (
              <p className="text-xs text-text-secondary">Bạn chưa gửi yêu cầu hỗ trợ nào.</p>
            ) : (
              tickets.map((tk) => (
                <div key={tk.id} className="rounded-lg bg-surface-bg p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-primary-navy">{tk.subject}</strong>
                    <StatusBadge tone={tk.status === "CLOSED" || tk.status === "RESOLVED" ? "success" : "warning"}>
                      {tk.status}
                    </StatusBadge>
                  </div>
                  <div className="mt-1 text-text-secondary">{tk.lotName}</div>
                  {tk.latestMessage ? <p className="mt-1 text-text-main">{tk.latestMessage}</p> : null}
                </div>
              ))
            )}
          </div>
        </section>
      ) : null}

      <button
        type="button"
        onClick={() => void handleLogout()}
        className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-error text-label-md font-semibold text-error hover:bg-error-bg"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        <span>Đăng xuất tài khoản</span>
      </button>
    </GoShell>
  );
}

export default function GoProfilePage() {
  return (
    <Suspense fallback={null}>
      <GoProfileContent />
    </Suspense>
  );
}
