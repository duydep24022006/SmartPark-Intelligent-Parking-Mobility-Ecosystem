"use client";

// SRS Traceability: A20-A27 (Partner Finance, Settlements, Assisted Top-Up A26)
import { KpiCard, StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { AssistedTopupForm } from "../components/AssistedTopupForm";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";

export default function PartnerFinancePage() {
  const { currentLot, selectedLotId, currentUser, backendConnected, loadState, offlineMode, liveFinance, assistedTopupLive } = usePartner();
  const lotConfirmed = backendConnected && !offlineMode && loadState.lots === "ready" &&
    Boolean(selectedLotId) && currentLot.id === selectedLotId;
  const finance = lotConfirmed && loadState.finance === "ready" && liveFinance?.lotId === currentLot.id
    ? liveFinance : null;
  const totalRevenue = finance ? finance.parkingRevenueVnd + finance.residentRevenueVnd : null;
  const unavailable = !lotConfirmed
    ? "Chưa xác nhận dữ liệu tài chính của bãi đang chọn."
    : loadState.finance === "loading"
      ? "Đang tải dữ liệu tài chính…"
      : loadState.finance === "forbidden"
        ? "Bạn không có quyền xem dữ liệu tài chính."
        : loadState.finance === "error"
          ? "Không thể tải dữ liệu tài chính. Chưa xác nhận số liệu."
          : "Chưa xác nhận dữ liệu tài chính của bãi đang chọn.";

  return (
    <PartnerShell title={`Tài chính, Đối soát & Nạp hộ Ví — ${currentLot.name}`}>
      <section className="order-2 grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1280px]:order-1 min-[1280px]:grid-cols-4">
        <KpiCard
          label="Tổng doanh thu ghi nhận"
          value={totalRevenue === null ? "—" : formatVnd(totalRevenue)}
          hint={finance ? `Lượt: ${formatVnd(finance.parkingRevenueVnd)} • Cư dân: ${formatVnd(finance.residentRevenueVnd)}` : unavailable}
          tone={finance ? "success" : "default"}
        />
        <KpiCard
          label="Tiền mặt nạp hộ tại quầy"
          value={finance ? formatVnd(finance.assistedTopupCashVnd) : "—"}
          hint={finance ? "Ghi sổ cái & gắn ca trực" : unavailable}
          tone={finance ? "blue" : "default"}
        />
        <KpiCard
          label="Ước tính chờ đối soát"
          value={finance ? formatVnd(finance.pendingSettlementVnd) : "—"}
          hint={finance ? "Theo số liệu đối soát ghi nhận" : unavailable}
          tone="default"
        />
        <KpiCard
          label="Đã nhận chi trả đối soát"
          value={finance ? formatVnd(finance.paidSettlementVnd) : "—"}
          hint={finance ? "Theo số liệu đã chi trả ghi nhận" : unavailable}
          tone={finance ? "success" : "default"}
        />
      </section>

      <div className="order-1 grid min-w-0 grid-cols-1 gap-6 min-[1280px]:order-2 min-[1280px]:grid-cols-12">
        <AssistedTopupForm key={`${currentLot.id}:${currentUser?.userId ?? ""}`} lotId={currentLot.id} lotName={currentLot.name} operatorId={currentUser?.userId ?? ""} connected={backendConnected && loadState.lots === "ready" && !offlineMode} submitTopup={assistedTopupLive} />

        <section className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-6 min-[1280px]:col-span-7">
          <h2 className="font-title text-section-title text-text-main">Lịch sử nạp hộ tại bãi</h2>
          {!finance ? (
            <p role="status" className="mt-3 text-sm text-text-secondary">{unavailable}</p>
          ) : finance.recentAssistedTopups.length === 0 ? (
            <p className="mt-3 text-sm text-text-secondary">
              Chưa có giao dịch nạp hộ tiền mặt nào được ghi nhận tại bãi này.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border-default text-xs font-semibold text-text-secondary">
                    <th className="py-2 pr-3">Mã đơn</th>
                    <th className="py-2 pr-3">Khách hàng</th>
                    <th className="py-2 pr-3 text-right">Số tiền</th>
                    <th className="py-2 pr-3">Thu ngân</th>
                    <th className="py-2 text-right">Thời gian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {finance.recentAssistedTopups.map((item) => (
                    <tr key={item.paymentId}>
                      <td className="py-2.5 pr-3 font-mono text-xs font-semibold">{item.code}</td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-text-main">{item.recipientName}</div>
                        <div className="font-mono text-xs text-text-secondary">{item.recipientSmartId}</div>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-semibold text-success">
                        +{formatVnd(item.amount)}
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-text-secondary">{item.operatorName}</td>
                      <td className="py-2.5 text-right font-mono text-xs text-text-secondary">
                        {formatShortVnTime(item.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <section className="order-3 min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-6">
        <h2 className="font-title text-section-title text-text-main">Lịch sử kỳ đối soát với SmartPark</h2>
        {!finance ? (
          <p role="status" className="mt-3 text-sm text-text-secondary">{unavailable}</p>
        ) : finance.settlements.length === 0 ? (
          <p className="mt-3 text-sm text-text-secondary">
            Chưa có kỳ đối soát nào được chốt cho bãi xe này.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border-default text-xs font-semibold text-text-secondary">
                  <th className="py-2 pr-3">Kỳ đối soát</th>
                  <th className="py-2 pr-3 text-right">Doanh thu gộp</th>
                  <th className="py-2 pr-3 text-right">Phí nền tảng</th>
                  <th className="py-2 pr-3 text-right">Thực nhận</th>
                  <th className="py-2 pr-3">Chứng từ</th>
                  <th className="py-2 text-right">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {finance.settlements.map((s) => (
                  <tr key={s.settlementId}>
                    <td className="py-2.5 pr-3 font-mono text-xs">
                      {formatShortVnTime(s.periodStart)} → {formatShortVnTime(s.periodEnd)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">{formatVnd(s.grossAmount)}</td>
                    <td className="py-2.5 pr-3 text-right font-mono text-text-secondary">
                      -{formatVnd(s.commissionAmount)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono font-semibold text-primary-navy">
                      {formatVnd(s.netPayoutAmount)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-text-secondary">
                      {s.transferRef ?? "Chờ chi trả"}
                    </td>
                    <td className="py-2.5 text-right">
                      <StatusBadge tone={s.status === "PAID" ? "success" : "warning"}>
                        {s.status === "PAID" ? "Đã chi trả" : s.status}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PartnerShell>
  );
}
