"use client";

// SRS Traceability: S21-S24, S49, S50, V31-01, BE-04 (Parking Lots, Lot Capability Governance & System Sessions)
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import {
  AlertBanner,
  CapacityBar,
  EmptyState,
  StatusBadge,
  formatShortVnTime,
  formatVnd,
  hasCoordinates,
  type MapLotPoint,
  type SessionLifecycleState,
} from "@smartpark/ui";
import { RefreshCw } from "lucide-react";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";
import { controlSessionPricing } from "@/features/lot/types/control-system-session";
import type { ParkingLotItem } from "@/lib/mock-data";
import { ControlLotGovernancePanel, LOT_TYPE_LABELS, OPERATING_MODE_LABELS } from "@/features/lot/components/ControlLotGovernancePanel";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

type DisplaySessionState = SessionLifecycleState | "CANCELLED" | "PENDING_PRICING" | "PRICING_UNCONFIRMED";
type WorkspacePanel = "sessions" | "network" | "governance";

const STATE_LABELS: Record<
  DisplaySessionState,
  { label: string; tone: "info" | "warning" | "success" | "error" | "neutral" }
> = {
  ENTRY_PENDING: { label: "Chờ vào cổng", tone: "neutral" },
  ACTIVE: { label: "Đang gửi", tone: "info" },
  PENDING_PRICING: { label: "Chờ tính phí", tone: "warning" },
  PRICING_UNCONFIRMED: { label: "Chưa xác nhận phí", tone: "warning" },
  AWAITING_PAYMENT: { label: "Chờ thanh toán", tone: "warning" },
  PAID_PENDING_EXIT: { label: "Đã thanh toán (Chờ ra cổng)", tone: "success" },
  EXIT_AUTHORIZED: { label: "Được phép ra", tone: "success" },
  EXITED: { label: "Đã ra khỏi bãi", tone: "neutral" },
  EXCEPTION: { label: "Ngoại lệ", tone: "error" },
  CANCELLED: { label: "Đã hủy", tone: "neutral" },
};

export default function ControlLotsAndSessionsPage() {
  const {
    role,
    backendConnected,
    liveLots,
    liveSessions,
    refreshControlData,
    governanceSessionRevision,
  } = useControlRole();
  const [lots, setLots] = useState<ParkingLotItem[]>([]);
  const [selectedLotId, setSelectedLotId] = useState<string>("");

  const [filterState, setFilterState] = useState<string>("ALL");
  const [plateQuery, setPlateQuery] = useState("");
  const [panel, setPanel] = useState<WorkspacePanel>("sessions");
  const [refreshing, setRefreshing] = useState(false);
  const [governanceRefreshRevision, setGovernanceRefreshRevision] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);

  async function handleRefresh() {
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await refreshControlData();
      if (panel === "governance") setGovernanceRefreshRevision(revision => revision + 1);
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    if (!backendConnected || liveLots.length === 0) {
      setLots([]);
      setSelectedLotId("");
      return;
    }
    const mappedLots: ParkingLotItem[] = liveLots.map((l) => ({
      id: l.id,
      name: l.name,
      partnerName: l.partnerName,
      lotType: l.lotType,
      operatingMode: l.operatingMode === "SEMI_AUTOMATED" ? "SEMI_AUTO" : l.operatingMode,
      indoor: l.environment === "INDOOR",
      snapshot: { capacity: l.capacity, present: l.present, held: l.held },
      status: l.status === "ACTIVE" ? "ONLINE" : "DEGRADED",
    }));
    setLots(mappedLots);
    setSelectedLotId((prev) => (prev && mappedLots.some((m) => m.id === prev) ? prev : mappedLots[0]!.id));
  }, [backendConnected, liveLots]);

  const selectedLot = backendConnected && liveLots.length > 0
    ? lots.find((l) => l.id === selectedLotId) ?? lots[0] ?? null
    : null;
  function handleSelectLot(lotId: string) { setSelectedLotId(lotId); }

  const effectiveSessions = (backendConnected ? liveSessions : []).map((s) => {
    const pricing = controlSessionPricing(s);
    const paymentState = s.status === "AWAITING_PAYMENT" || s.status === "PAID" || s.status === "COMPLETED";
    const state: DisplaySessionState = paymentState && pricing.kind !== "confirmed"
      ? pricing.kind === "pending" ? "PENDING_PRICING" : "PRICING_UNCONFIRMED"
      : s.status === "PAID" ? "PAID_PENDING_EXIT"
        : s.status === "COMPLETED" ? "EXITED"
          : s.status === "AWAITING_PAYMENT" ? "AWAITING_PAYMENT"
            : s.status === "EXCEPTION" ? "EXCEPTION"
              : s.status === "CANCELLED" ? "CANCELLED" : "ACTIVE";
    return {
      key: s.id,
      id: s.id.slice(0, 8).toUpperCase(),
      plate: s.plate,
      customer: s.customerName,
      smartId: s.smartId,
      lotName: s.lotName,
      entryTime: formatShortVnTime(s.entryAt),
      pricingKind: pricing.kind,
      feeLabel: pricing.kind === "confirmed" ? formatVnd(pricing.amount) :
        pricing.kind === "pending" ? "Chưa chốt phí" : "Chưa xác nhận phí",
      state,
    };
  });

  const filteredSessions = effectiveSessions.filter((s) => {
    const matchState = filterState === "ALL" || s.state === filterState ||
      (filterState === "PENDING_PRICING" && s.pricingKind === "pending") ||
      (filterState === "PRICING_UNCONFIRMED" && s.pricingKind === "unknown");
    const matchPlate =
      !plateQuery.trim() ||
      s.plate.toLowerCase().includes(plateQuery.trim().toLowerCase()) ||
      s.smartId.toLowerCase().includes(plateQuery.trim().toLowerCase());
    return matchState && matchPlate;
  });


  const adminMapLots: MapLotPoint[] = useMemo(
    () =>
      liveLots
        .filter(hasCoordinates)
        .map((l) => ({
          id: l.id,
          name: l.name,
          address: l.address,
          latitude: l.latitude,
          longitude: l.longitude,
          available: l.available,
          capacity: l.capacity,
          motorbikeCapacity: l.motorbikeCapacity ?? 0,
          motorbikeAvailable: l.motorbikeAvailable ?? 0,
          carCapacity: l.carCapacity ?? 0,
          carAvailable: l.carAvailable ?? 0,
          lotType: l.lotType,
          status: l.status,
        })),
    [liveLots]
  );

  return (
    <ControlShell
      title="Mạng lưới bãi xe & Phiên gửi toàn hệ thống"
      subtitle="Tìm phiên gửi xe, xem sức chứa và kiểm tra cấu hình bãi."
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Nội dung mạng lưới" className="flex flex-wrap gap-2">
          {([
            ["sessions", "Phiên gửi xe"],
            ["network", "Bản đồ & sức chứa"],
            ["governance", "Cấu hình bãi"],
          ] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={panel === key} onClick={() => setPanel(key)}
              className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${panel === key
                ? "border-action-blue bg-action-blue text-white"
                : "border-border-strong bg-surface text-primary-navy"}`}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => void handleRefresh()} disabled={refreshing} className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy disabled:opacity-50">
          <RefreshCw className="h-4 w-4" aria-hidden="true" />{refreshing ? "Đang tải lại…" : "Tải lại dữ liệu"}
        </button>
      </div>
      {refreshFailed ? <AlertBanner tone="warning">Không thể tải lại dữ liệu. Hãy thử lại.</AlertBanner> : null}
      <p className="text-xs text-text-secondary">Dữ liệu đã tải gần nhất; chưa xác nhận cập nhật trực tiếp.</p>
      {panel === "sessions" ? (
      <section className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-3 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-title text-base font-semibold text-primary-navy">
            Danh sách phiên gửi xe
          </h2>
          <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:w-auto sm:grid-cols-2">
            <label className="text-sm">
              <span className="sr-only">Tìm biển số hoặc SmartID</span>
              <input
                type="search"
                value={plateQuery}
                onChange={(e) => setPlateQuery(e.target.value)}
                placeholder="Lọc biển số / SmartID..."
                className="min-h-[44px] w-full min-w-0 rounded-md border border-border-strong px-3 text-sm"
              />
            </label>
            <label className="text-sm">
              <span className="sr-only">Lọc trạng thái phiên</span>
              <select
                value={filterState}
                onChange={(e) => setFilterState(e.target.value)}
                aria-label="Lọc theo trạng thái phiên gửi xe"
                className="min-h-[44px] w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="ACTIVE">Đang gửi</option>
                <option value="PENDING_PRICING">Chờ tính phí</option>
                <option value="PRICING_UNCONFIRMED">Chưa xác nhận phí</option>
                <option value="AWAITING_PAYMENT">Chờ thanh toán</option>
                <option value="PAID_PENDING_EXIT">Đã thanh toán (Chờ ra cổng)</option>
                <option value="EXITED">Đã ra khỏi bãi</option>
                <option value="EXCEPTION">Ngoại lệ</option>
                <option value="CANCELLED">Đã hủy</option>
              </select>
            </label>
          </div>
        </div>

        <p className="text-xs text-text-secondary" role="status">{effectiveSessions.length
          ? `Hiển thị ${filteredSessions.length}/${effectiveSessions.length} phiên đã tải (tối đa 100 phiên gần nhất).`
          : "Chưa xác nhận danh sách phiên: có thể đang trống hoặc chưa tải được."}</p>
        {effectiveSessions.length === 0 ? (
          <EmptyState
            title="Chưa xác nhận danh sách phiên gửi xe"
            description="Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu để kiểm tra."
          />
        ) : filteredSessions.length === 0 ? (
          <EmptyState
            title="Không tìm thấy phiên gửi xe phù hợp"
            description="Thử xóa từ khóa biển số hoặc chọn lại bộ lọc 'Tất cả trạng thái'."
          />
        ) : (
          <>
          <ul className="divide-y divide-border-default sm:hidden">
            {filteredSessions.map((s) => (
              <li key={s.key} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0"><p className="font-mono font-semibold text-primary-navy">{s.plate}</p><p className="text-xs text-text-secondary">#{s.id}</p></div>
                  <StatusBadge tone={STATE_LABELS[s.state].tone}>{STATE_LABELS[s.state].label}</StatusBadge>
                </div>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="min-w-0"><dt className="text-text-secondary">Khách hàng</dt><dd className="break-words">{s.customer} • {s.smartId}</dd></div>
                  <div className="min-w-0"><dt className="text-text-secondary">Bãi xe</dt><dd className="break-words">{s.lotName}</dd></div>
                  <div><dt className="text-text-secondary">Giờ vào</dt><dd>{s.entryTime}</dd></div>
                  <div><dt className="text-text-secondary">Phí</dt><dd className="font-semibold">{s.feeLabel}</dd></div>
                </dl>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                  <th scope="col" className="px-4 py-3">Mã phiên / Biển số</th>
                  <th scope="col" className="px-4 py-3">Khách hàng</th>
                  <th scope="col" className="px-4 py-3">Bãi xe</th>
                  <th scope="col" className="px-4 py-3">Giờ vào</th>
                  <th scope="col" className="px-4 py-3 text-right">Phí</th>
                  <th scope="col" className="px-4 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-default">
                {filteredSessions.map((s) => {
                  const meta = STATE_LABELS[s.state];
                  return (
                    <tr key={s.key} className="hover:bg-surface-bg">
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-primary-navy">{s.plate}</div>
                        <div className="font-mono text-xs text-text-secondary">#{s.id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{s.customer}</div>
                        <div className="font-mono text-xs text-text-secondary">{s.smartId}</div>
                      </td>
                      <td className="px-4 py-3">{s.lotName}</td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums">{s.entryTime}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{s.feeLabel}</td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={meta.tone}>{meta.label}</StatusBadge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </section>
      ) : panel === "network" ? (
        <>
      {backendConnected ? liveLots.filter((lot) => !hasCoordinates(lot)).map((lot) => (
        <p key={lot.id} className="text-xs">{lot.name} — Chưa có tọa độ hợp lệ</p>
      )) : null}
      {backendConnected && adminMapLots.length > 0 ? (
        <ParkingLotsMap
          lots={adminMapLots}
          selectedLotId={selectedLotId}
          onSelectLot={(id) => handleSelectLot(id)}
          roleView="ADMIN"
          heightClass="h-[320px]"
          title="Bản đồ kiểm soát toàn mạng lưới bãi xe SmartPark"
        />
      ) : null}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {backendConnected && liveLots.length > 0 ? lots.map((lot) => {
          const configVersion = liveLots.find(row => row.id === lot.id)?.configVersion;
          const isSelected = selectedLot ? lot.id === selectedLot.id : false;
          return (
            <div
              key={lot.id}
              className={`rounded-xl border bg-surface p-5 transition-colors ${
                isSelected ? "border-primary-blue ring-1 ring-primary-blue/20" : "border-border-default"
              }`}
            >
              <div className="mb-3 flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-title text-base font-semibold text-primary-navy">{lot.name}</h2>
                  <p className="text-xs text-text-secondary">
                    {lot.partnerName} • {lot.indoor ? "Trong nhà" : "Ngoài trời"} •{" "}
                    {LOT_TYPE_LABELS[lot.lotType]} ({OPERATING_MODE_LABELS[lot.operatingMode]})
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {Number.isSafeInteger(configVersion) && Number(configVersion) >= 1 ? <StatusBadge tone="info">v{configVersion} (đã tải)</StatusBadge> : null}
                  <StatusBadge tone={lot.status === "ONLINE" ? "success" : "warning"}>
                    {lot.status === "ONLINE" ? "Đang hoạt động" : "Không hoạt động"}
                  </StatusBadge>
                </div>
              </div>
              <CapacityBar snapshot={lot.snapshot} />
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => { handleSelectLot(lot.id); setPanel("governance"); }}
                  className="min-h-[44px] rounded-md border border-border-strong px-3 text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
                >
                  {isSelected ? "Xem cấu hình đang chọn" : "Xem cấu hình bãi"}
                </button>
              </div>
            </div>
          );
        }) : <EmptyState title="Chưa xác nhận danh sách bãi xe" description="Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu." />}
      </section>

        </>
      ) : (
      <ControlLotGovernancePanel key={JSON.stringify([selectedLot?.id, role, governanceSessionRevision, governanceRefreshRevision])}
        lots={lots} lotId={selectedLot?.id ?? ""} onSelectLot={handleSelectLot} />
      )}
    </ControlShell>
  );
}
