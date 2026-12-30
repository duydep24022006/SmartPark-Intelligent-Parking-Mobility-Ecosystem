"use client";

// SRS Traceability: A20-A27 (Partner Finance, Settlements, Assisted Top-Up A26)
import { KpiCard, StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { AssistedTopupForm } from "../components/AssistedTopupForm";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";

export default function PartnerFinancePage() {
  const { currentLot, currentUser, backendConnected, loadState, offlineMode, liveFinance, assistedTopupLive } = usePartner();
  const totalRevenue = (liveFinance?.parkingRevenueVnd ?? 0) + (liveFinance?.residentRevenueVnd ?? 0);

  return (
    <PartnerShell title={`Tài chính, Đối soát & Nạp hộ Ví — ${currentLot.name}`}>
      <section className="order-2 grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1280px]:order-1 min-[1280px]:grid-cols-4">
        <KpiCard
          label="Tổng doanh thu ghi nhận"
          value={formatVnd(totalRevenue)}
          hint={`Lượt: ${formatVnd(liveFinance?.parkingRevenueVnd ?? 0)} • Cư dân: ${formatVnd(liveFinance?.residentRevenueVnd ?? 0)}`}
          tone="success"
        />
        <KpiCard
          label="Tiền mặt nạp hộ tại quầy"
          value={formatVnd(liveFinance?.assistedTopupCashVnd ?? 0)}
          hint="Ghi sổ cái & gắn ca trực"
          tone="blue"
        />
        <KpiCard
          label="Ước tính chờ đối soát"
          value={formatVnd(liveFinance?.pendingSettlementVnd ?? 0)}
          hint="Sau phí nền tảng 2% (Sandbox)"
          tone="default"
        />
        <KpiCard
          label="Đã nhận chi trả đối soát"
          value={formatVnd(liveFinance?.paidSettlementVnd ?? 0)}
          hint="Đã có chứng từ ngân hàng"
          tone="success"
        />
      </section>

      <div className="order-1 grid min-w-0 grid-cols-1 gap-6 min-[1280px]:order-2 min-[1280px]:grid-cols-12">
        <AssistedTopupForm key={`${currentLot.id}:${currentUser?.userId ?? ""}`} lotId={currentLot.id} lotName={currentLot.name} operatorId={currentUser?.userId ?? ""} connected={backendConnected && loadState.lots === "ready" && !offlineMode} submitTopup={assistedTopupLive} />

        <section className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-6 min-[1280px]:col-span-7">
          <h2 className="font-title text-section-title text-text-main">Lịch sử nạp hộ tại bãi</h2>
          {!liveFinance || liveFinance.recentAssistedTopups.length === 0 ? (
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
                  {liveFinance.recentAssistedTopups.map((item) => (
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
        {!liveFinance || liveFinance.settlements.length === 0 ? (
          <p className="mt-3 text-sm text-text-secondary">
            Chưa có kỳ đối soát nào được chốt cho bãi xe này. Doanh thu mới đang tích lũy vào kỳ chờ đối soát.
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
                {liveFinance.settlements.map((s) => (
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
