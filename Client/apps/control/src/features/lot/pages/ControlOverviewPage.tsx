"use client";

// SRS Traceability: S02 (Platform Dashboard), S16 (Work Center), S21 (Network Capacity)
import Link from "next/link";
import { useState } from "react";
import { AlertBanner, KpiCard, StatusBadge } from "@smartpark/ui";
import { RefreshCw } from "lucide-react";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";

type LotFilter = "all" | "commercial" | "residential";

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Đang hoạt động",
  PENDING: "Chờ phê duyệt",
  SUSPENDED: "Tạm ngưng",
  CLOSED: "Đã đóng",
};

const number = (value: number) => value.toLocaleString("vi-VN");
const unknown = "Chưa có dữ liệu";
const openStatuses = new Set(["ACTIVE", "AWAITING_PAYMENT", "PAID", "EXCEPTION"]);

export default function ControlDashboardPage() {
  const { role, backendConnected, liveLots, liveSessions, livePartners, liveKycVehicles, refreshControlData } = useControlRole();
  const [lotFilter, setLotFilter] = useState<LotFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  // The provider cannot distinguish a successful empty response from a failed
  // or not-yet-loaded slice. Do not replace unknown values with zero.
  const lots = backendConnected ? liveLots : [];
  const sessions = backendConnected ? liveSessions : [];
  const partners = backendConnected ? livePartners : [];
  const vehicles = backendConnected ? liveKycVehicles : [];
  const activeLots = lots.filter((lot) => lot.status === "ACTIVE").length;
  const capacity = lots.reduce((sum, lot) => sum + lot.capacity, 0);
  const present = lots.reduce((sum, lot) => sum + lot.present, 0);
  const held = lots.reduce((sum, lot) => sum + lot.held, 0);
  const openSessions = sessions.filter((session) => openStatuses.has(session.status)).length;
  const pendingPartners = partners.filter((partner) => partner.status === "PENDING_APPROVAL").length;
  const pendingVehicles = vehicles.filter((vehicle) => vehicle.status === "PENDING").length;
  const canViewFinance = role === "SYS_ADMIN" || role === "SYS_ACCOUNTANT";

  const effectiveLots = lots.map((lot) => {
    const residential = ["RESIDENTIAL", "MINI_APARTMENT", "HOUSEHOLD"].includes(lot.lotType);
    return {
      ...lot,
      group: (residential ? "residential" : "commercial") as LotFilter,
      sub: residential ? "Cư dân" : "Thương mại / Công cộng",
      statusLabel: STATUS_LABELS[lot.status] ?? lot.status,
    };
  });
  const visibleLots = effectiveLots.filter((lot) => lotFilter === "all" || lot.group === lotFilter);
  const tabs = [
    { key: "all", label: "Tất cả", count: effectiveLots.length },
    { key: "commercial", label: "Thương mại / Công cộng", count: effectiveLots.filter((lot) => lot.group === "commercial").length },
    { key: "residential", label: "Cư dân", count: effectiveLots.filter((lot) => lot.group === "residential").length },
  ] as const;

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await refreshControlData();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <ControlShell
      title="Tổng quan điều hành toàn mạng lưới"
      subtitle="Xem sức chứa, phiên gửi và hồ sơ cần xử lý từ dữ liệu đã tải."
      actions={
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-strong bg-surface px-4 py-2 font-label text-label-md text-text-main hover:bg-surface-subtle disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          {refreshing ? "Đang tải lại…" : "Tải lại dữ liệu"}
        </button>
      }
    >
      {!backendConnected || refreshFailed ? (
        <AlertBanner tone="warning">Chưa xác nhận kết nối dữ liệu. Hãy tải lại để kiểm tra.</AlertBanner>
      ) : null}
      {backendConnected && (!lots.length || !sessions.length || !partners.length || !vehicles.length) ? (
        <AlertBanner tone="info">Một số danh sách đang trống hoặc chưa tải được. Không dùng số 0 thay cho dữ liệu chưa xác nhận.</AlertBanner>
      ) : null}
      <section aria-label="Chỉ số điều hành" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Bãi xe đang hoạt động"
          value={lots.length ? `${number(activeLots)} / ${number(lots.length)}` : unknown}
          hint="Theo trạng thái đăng ký bãi, không phải trạng thái thiết bị."
        />
        <KpiCard
          label="Xe đang đỗ / Tổng sức chứa"
          value={lots.length ? `${number(present)} / ${number(capacity)}` : unknown}
          hint={lots.length ? `${number(held)} chỗ đang giữ` : "Chưa xác nhận sức chứa."}
        />
        <KpiCard
          label="Phiên chưa kết thúc"
          value={sessions.length ? number(openSessions) : unknown}
          hint={sessions.length ? `Trong ${number(sessions.length)} phiên tải về (tối đa 100).` : "Chưa xác nhận danh sách phiên."}
        />
        <KpiCard
          label="Hồ sơ chờ xử lý"
          value={partners.length && vehicles.length ? number(pendingPartners + pendingVehicles) : unknown}
          hint={`Đối tác: ${partners.length ? number(pendingPartners) : "—"} • Phương tiện: ${vehicles.length ? number(pendingVehicles) : "—"}. Trong danh sách tải về (tối đa 50 mỗi loại).`}
        />
      </section>

      <section aria-label="Việc cần xử lý" className="flex flex-wrap gap-2">
        <Link href="/partners" className="inline-flex min-h-[44px] items-center rounded-md bg-action-blue px-4 py-2 text-sm font-semibold text-white hover:bg-action-blue-hover">Xem hồ sơ đối tác</Link>
        <Link href="/customers" className="inline-flex min-h-[44px] items-center rounded-md border border-border-strong bg-surface px-4 py-2 text-sm font-semibold text-text-main hover:bg-surface-subtle">Xem hồ sơ phương tiện</Link>
      </section>

      <section className="min-w-0 overflow-hidden rounded-lg border border-border-default bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default p-4">
          <div>
            <h2 className="font-title text-section-title text-text-main">Sức chứa mạng lưới bãi xe</h2>
            <p className="text-body-sm text-text-secondary">Tổng sức chứa, xe đang đỗ, chỗ giữ và chỗ còn trống trong danh sách đã tải.</p>
          </div>
          <div role="group" aria-label="Lọc mô hình bãi xe" className="flex flex-wrap gap-2">
            {tabs.map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={lotFilter === tab.key}
                onClick={() => setLotFilter(tab.key)}
                className={`min-h-[44px] rounded-sm px-3 py-1.5 text-label-sm transition-colors ${lotFilter === tab.key
                  ? "bg-action-tint text-on-action-tint"
                  : "bg-surface-subtle text-on-surface-subtle hover:bg-border-default"}`}
              >
                {tab.label}{lots.length ? ` (${tab.count})` : ""}
              </button>
            ))}
          </div>
        </div>
        {!lots.length ? (
          <p role="status" className="p-5 text-sm text-text-secondary">Danh sách bãi đang trống hoặc chưa tải được. Hãy tải lại để kiểm tra.</p>
        ) : !visibleLots.length ? (
          <p role="status" className="p-5 text-sm text-text-secondary">Không có bãi phù hợp bộ lọc. Chọn Tất cả để xem lại.</p>
        ) : (
          <>
            <ul className="divide-y divide-border-default sm:hidden">
              {visibleLots.map((lot) => (
                <li key={lot.id} className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0"><div className="break-words font-semibold">{lot.name}</div><div className="text-xs text-text-secondary">{lot.sub}</div></div>
                    <StatusBadge tone={lot.status === "ACTIVE" ? "success" : "neutral"}>{lot.statusLabel}</StatusBadge>
                  </div>
                  <dl className="grid grid-cols-2 gap-3 text-sm">
                    {[["Tổng sức chứa", lot.capacity], ["Đang đỗ", lot.present], ["Giữ chỗ", lot.held], ["Còn trống", lot.available]].map(([label, value]) => (
                      <div key={label} className="rounded-md bg-surface-subtle p-2"><dt className="text-xs text-text-secondary">{label}</dt><dd className="font-mono font-semibold">{value}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                    {["Bãi xe / Mô hình", "Tổng sức chứa", "Đang đỗ", "Giữ chỗ", "Còn trống", "Trạng thái"].map((column) => (
                      <th key={column} scope="col" className="px-4 py-3">{column}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {visibleLots.map((lot) => (
                    <tr key={lot.id} className="hover:bg-surface-bg">
                      <td className="px-4 py-3"><div className="font-semibold">{lot.name}</div><div className="text-xs text-text-secondary">{lot.sub}</div></td>
                      {[lot.capacity, lot.present, lot.held, lot.available].map((value, index) => <td key={index} className="px-4 py-3 font-mono tabular-nums">{value}</td>)}
                      <td className="px-4 py-3"><StatusBadge tone={lot.status === "ACTIVE" ? "success" : "neutral"}>{lot.statusLabel}</StatusBadge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
      <section className="rounded-lg border border-border-default bg-surface p-4">
        <h2 className="font-title text-section-title text-text-main">Báo cáo và doanh thu</h2>
        <p className="mt-1 text-sm text-text-secondary">Chưa có dữ liệu doanh thu qua ví theo ngày hoặc chức năng xuất báo cáo ngày tại đây.</p>
        {canViewFinance ? <Link href="/finance" className="mt-3 inline-flex min-h-[44px] items-center rounded-md border border-border-strong px-4 py-2 text-sm font-semibold text-primary-navy hover:bg-surface-subtle">Xem đối soát tài chính</Link> : null}
      </section>
    </ControlShell>
  );
}
