"use client";

// SRS Traceability: S02 (Platform Dashboard), S16 (Work Center), S21 (Network Capacity)
import Link from "next/link";
import { useState } from "react";
import { AlertBanner, KpiCard, StatusBadge } from "@smartpark/ui";
import { RefreshCw } from "lucide-react";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";
import { isOverviewConfirmed, overviewStatusText } from "@/features/lot/types/control-overview-sources";
import { ControlOperationalReport } from "@/features/lot/components/ControlOperationalReport";
import type { OperationalReport } from "@/features/lot/types/control-operational-report";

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
  const { role, backendConnected, liveLots, lotListStatus, liveSessions, livePartners, liveKycVehicles, overviewReadStates, liveMonitoring, monitoringState, refreshControlData } = useControlRole();
  const [lotFilter, setLotFilter] = useState<LotFilter>("all");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const monitoring = backendConnected && monitoringState === "ready" ? liveMonitoring : null;
  const lotsConfirmed = backendConnected && isOverviewConfirmed(lotListStatus);
  const sessionsConfirmed = backendConnected && isOverviewConfirmed(overviewReadStates.sessions);
  const partnersConfirmed = backendConnected && isOverviewConfirmed(overviewReadStates.partners);
  const vehiclesConfirmed = backendConnected && isOverviewConfirmed(overviewReadStates.kyc);
  const lots = lotsConfirmed ? liveLots : [];
  const sessions = sessionsConfirmed ? liveSessions : [];
  const partners = partnersConfirmed ? livePartners : [];
  const vehicles = vehiclesConfirmed ? liveKycVehicles : [];
  const sources = [
    { label: "Bãi xe", status: lotListStatus, confirmed: lotsConfirmed },
    { label: "Phiên gửi xe", status: overviewReadStates.sessions, confirmed: sessionsConfirmed },
    { label: "Hồ sơ đối tác", status: overviewReadStates.partners, confirmed: partnersConfirmed },
    { label: "KYC phương tiện", status: overviewReadStates.kyc, confirmed: vehiclesConfirmed },
  ];
  const unconfirmed = sources.filter(source => !source.confirmed);
  const sourceText = (status: Parameters<typeof overviewStatusText>[0]) => overviewStatusText(backendConnected ? status : "idle");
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
  const operationalReport: OperationalReport = {
    role,
    sources: [
      { key: "lots", label: "Bãi xe", confirmed: lotsConfirmed, status: sourceText(lotListStatus), scope: lotsConfirmed ? `${number(lots.length)} bãi đã tải, không theo bộ lọc bên dưới` : "Danh sách bãi được phép xem",
        metrics: [{ label: "Bãi đang hoạt động", value: activeLots }, { label: "Bãi đã tải", value: lots.length }, { label: "Tổng sức chứa", value: capacity }, { label: "Đang đỗ", value: present }, { label: "Giữ chỗ", value: held }] },
      { key: "sessions", label: "Phiên gửi xe", confirmed: sessionsConfirmed, status: sourceText(overviewReadStates.sessions), scope: sessionsConfirmed ? `${number(sessions.length)} phiên đã tải (tối đa 100)` : "Giới hạn đọc tối đa 100 phiên",
        metrics: [{ label: "Phiên chưa kết thúc", value: openSessions }] },
      { key: "partners", label: "Hồ sơ đối tác", confirmed: partnersConfirmed, status: sourceText(overviewReadStates.partners), scope: partnersConfirmed ? `${number(partners.length)} hồ sơ đã tải (tối đa 50)` : "Giới hạn đọc tối đa 50 hồ sơ",
        metrics: [{ label: "Hồ sơ chờ duyệt", value: pendingPartners }] },
      { key: "vehicles", label: "KYC phương tiện", confirmed: vehiclesConfirmed, status: sourceText(overviewReadStates.kyc), scope: vehiclesConfirmed ? `${number(vehicles.length)} hồ sơ đã tải (tối đa 50)` : "Giới hạn đọc tối đa 50 hồ sơ",
        metrics: [{ label: "Hồ sơ chờ xử lý", value: pendingVehicles }] },
      { key: "monitoring", label: "Giám sát kỹ thuật", confirmed: monitoring !== null, status: monitoring ? "Đã xác nhận dữ liệu tải về" : !backendConnected ? "Chưa xác nhận dữ liệu" : monitoringState === "loading" ? "Đang tải" : "Không thể xác nhận dữ liệu",
        scope: "Dữ liệu giám sát, không phải xác nhận hoạt động vật lý trực tiếp",
        metrics: [{ label: "Tổng thiết bị", value: monitoring?.totalDevices ?? null }, { label: "Thiết bị hoạt động", value: monitoring?.onlineDevices ?? null }, { label: "Thiết bị cần chú ý", value: monitoring?.warningDevices ?? null }, { label: "Sự cố đang mở", value: monitoring?.openIncidents ?? null }] },
    ],
    lots: effectiveLots,
  };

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
      subtitle="Xem sức chứa, phiên gửi, hồ sơ và giám sát kỹ thuật từ dữ liệu đã tải."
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
      {backendConnected && unconfirmed.length > 0 ? (
        <AlertBanner tone={unconfirmed.some(source => source.status === "error" || source.status === "forbidden") ? "warning" : "info"}>
          <p className="font-semibold">Chưa xác nhận đầy đủ số liệu điều hành.</p>
          <p className="mt-1">{unconfirmed.map(source => `${source.label}: ${sourceText(source.status)}`).join(" • ")}. Hãy tải lại nếu cần.</p>
        </AlertBanner>
      ) : null}
      <section aria-label="Chỉ số điều hành" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="Bãi xe đang hoạt động"
          value={lotsConfirmed ? `${number(activeLots)} / ${number(lots.length)}` : unknown}
          hint={lotsConfirmed ? "Theo trạng thái đăng ký bãi, không phải trạng thái thiết bị." : sourceText(lotListStatus)}
        />
        <KpiCard
          label="Xe đang đỗ / Tổng sức chứa"
          value={lotsConfirmed ? `${number(present)} / ${number(capacity)}` : unknown}
          hint={lotsConfirmed ? `${number(held)} chỗ đang giữ` : sourceText(lotListStatus)}
        />
        <KpiCard
          label="Phiên chưa kết thúc"
          value={sessionsConfirmed ? number(openSessions) : unknown}
          hint={sessionsConfirmed ? `Trong ${number(sessions.length)} phiên tải về (tối đa 100).` : sourceText(overviewReadStates.sessions)}
        />
        <KpiCard
          label="Hồ sơ chờ xử lý"
          value={partnersConfirmed && vehiclesConfirmed ? number(pendingPartners + pendingVehicles) : unknown}
          hint={`Đối tác: ${partnersConfirmed ? number(pendingPartners) : sourceText(overviewReadStates.partners)} • Phương tiện: ${vehiclesConfirmed ? number(pendingVehicles) : sourceText(overviewReadStates.kyc)}. Trong danh sách tải về (tối đa 50 mỗi loại).`}
        />
      </section>

      <section aria-label="Giám sát kỹ thuật toàn mạng" className="space-y-3 rounded-lg border border-border-default bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-title text-section-title text-text-main">Giám sát kỹ thuật toàn mạng</h2>
            <p className="text-sm text-text-secondary">Theo dữ liệu giám sát đã tải, không phải xác nhận hoạt động vật lý trực tiếp.</p>
          </div>
          <Link href="/monitoring" className="inline-flex min-h-[44px] items-center rounded-md border border-border-strong px-4 py-2 text-sm font-semibold text-primary-navy hover:bg-surface-subtle">Xem giám sát kỹ thuật</Link>
        </div>
        {!monitoring ? <p role="status" className="text-sm text-text-secondary">{monitoringState === "idle" || monitoringState === "loading" ? "Đang tải dữ liệu giám sát." : "Không thể xác nhận dữ liệu giám sát."}</p> : null}
        <div className="grid min-w-0 gap-3 sm:grid-cols-3">
          <KpiCard label="Thiết bị hoạt động / Tổng" value={monitoring ? `${number(monitoring.onlineDevices)} / ${number(monitoring.totalDevices)}` : unknown} />
          <div className="min-w-0 space-y-2">
            <KpiCard label="Thiết bị cần chú ý" value={monitoring ? number(monitoring.warningDevices) : unknown} hint="Suy giảm, ngoại tuyến hoặc bảo trì." />
            {monitoring && monitoring.warningDevices > 0 ? <Link href="/monitoring?attention=1" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-navy underline">Xem thiết bị cần chú ý</Link> : null}
          </div>
          <KpiCard label="Sự cố kỹ thuật đang mở" value={monitoring ? number(monitoring.openIncidents) : unknown} hint="Tổng toàn mạng; chưa có chi tiết từng sự cố." />
        </div>
      </section>

      <ControlOperationalReport report={operationalReport} />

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
                {tab.label}{lotsConfirmed ? ` (${tab.count})` : ""}
              </button>
            ))}
          </div>
        </div>
        {!lots.length ? (
          <p role="status" className="p-5 text-sm text-text-secondary">{lotsConfirmed ? "Danh sách bãi xe đã xác nhận và đang trống." : `${sourceText(lotListStatus)} cho danh sách bãi xe. Hãy tải lại để kiểm tra.`}</p>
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
                  <Link href={`/monitoring?lotId=${encodeURIComponent(lot.id)}`} aria-label={`Giám sát thiết bị của ${lot.name}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-navy underline">Giám sát thiết bị</Link>
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                    {["Bãi xe / Mô hình", "Tổng sức chứa", "Đang đỗ", "Giữ chỗ", "Còn trống", "Trạng thái", "Thiết bị"].map((column) => (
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
                      <td className="px-4 py-3"><Link href={`/monitoring?lotId=${encodeURIComponent(lot.id)}`} aria-label={`Giám sát thiết bị của ${lot.name}`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-navy underline">Giám sát thiết bị</Link></td>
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
