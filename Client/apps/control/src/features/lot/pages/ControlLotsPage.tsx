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
  type LotType,
  type MapLotPoint,
  type OperatingMode,
  type SessionLifecycleState,
} from "@smartpark/ui";
import { CheckCircle2, Info, RefreshCw, ShieldAlert, Sliders } from "lucide-react";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";
import { controlSessionPricing } from "@/features/lot/types/control-system-session";
import type { ParkingLotItem } from "@/lib/mock-data";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

type CapabilityKey =
  | "MANUAL_ENTRY"
  | "QR_SCAN"
  | "PHOTO_CAPTURE"
  | "RESIDENT_MANAGEMENT"
  | "MONTHLY_PASS"
  | "GUEST_PARKING"
  | "CASH_PAYMENT"
  | "WALLET_PAYMENT"
  | "RESERVATION"
  | "SHIFT_MANAGEMENT"
  | "MULTI_GATE"
  | "ALPR"
  | "AUTO_BARRIER";

type UiPresetOption = "LITE" | "STANDARD" | "ADVANCED";

interface LotGovernanceRecord {
  lotType: LotType;
  operatingMode: OperatingMode;
  uiPreset: UiPresetOption;
  configVersion: number;
  capabilities: Record<CapabilityKey, boolean>;
}

const CAPABILITY_ITEMS: { key: CapabilityKey; label: string; hint: string }[] = [
  { key: "MANUAL_ENTRY", label: "Vào/Ra thủ công", hint: "Ghi nhận biển số trực tiếp tại cổng" },
  { key: "QR_SCAN", label: "Quét QR / SmartID", hint: "Xác thực vào/ra qua mã QR động" },
  { key: "PHOTO_CAPTURE", label: "Chụp ảnh đối soát", hint: "Lưu ảnh bằng chứng vào/ra" },
  { key: "RESIDENT_MANAGEMENT", label: "Quản lý cư dân", hint: "Duyệt hộ dân và xe cư dân" },
  { key: "MONTHLY_PASS", label: "Vé tháng", hint: "Phát hành và gia hạn vé tháng" },
  { key: "GUEST_PARKING", label: "Khách vãng lai", hint: "Nhận xe chưa đăng ký tài khoản" },
  { key: "CASH_PAYMENT", label: "Thu tiền mặt", hint: "Thanh toán tiền mặt và sổ quỹ ca" },
  { key: "WALLET_PAYMENT", label: "Thanh toán Ví / QR", hint: "Thu phí không tiền mặt tự động" },
  { key: "RESERVATION", label: "Đặt chỗ trước", hint: "Giữ suất theo hạn mức sức chứa" },
  { key: "SHIFT_MANAGEMENT", label: "Bàn giao ca", hint: "Mở ca và đối soát quỹ cuối ca" },
  { key: "MULTI_GATE", label: "Đa làn cổng", hint: "Quản lý đồng thời nhiều cổng vào/ra" },
  { key: "ALPR", label: "Camera ALPR", hint: "Đọc biển số tự động qua camera" },
  { key: "AUTO_BARRIER", label: "Barrier tự động", hint: "Tự động mở cần chắn khi hợp lệ" },
];

const LOT_TYPE_LABELS: Record<LotType, string> = {
  HOUSEHOLD: "Hộ gia đình",
  MINI_APARTMENT: "Chung cư mini",
  RESIDENTIAL: "Chung cư / Khu dân cư",
  OFFICE: "Tòa nhà văn phòng",
  COMMERCIAL: "Thương mại / Trung tâm",
  PUBLIC: "Bãi công cộng",
};

const OPERATING_MODE_LABELS: Record<OperatingMode, string> = {
  MANUAL: "Thủ công",
  SEMI_AUTO: "Bán tự động",
  AUTOMATED: "Tự động",
};

const UI_PRESET_LABELS: Record<UiPresetOption, string> = {
  LITE: "Tinh gọn",
  STANDARD: "Tiêu chuẩn",
  ADVANCED: "Nâng cao",
};

const EMPTY_CAPABILITIES: Record<CapabilityKey, boolean> = {
  MANUAL_ENTRY: false,
  QR_SCAN: false,
  PHOTO_CAPTURE: false,
  RESIDENT_MANAGEMENT: false,
  MONTHLY_PASS: false,
  GUEST_PARKING: false,
  CASH_PAYMENT: false,
  WALLET_PAYMENT: false,
  RESERVATION: false,
  SHIFT_MANAGEMENT: false,
  MULTI_GATE: false,
  ALPR: false,
  AUTO_BARRIER: false,
};

const EMPTY_GOVERNANCE: LotGovernanceRecord = {
  lotType: "COMMERCIAL",
  operatingMode: "MANUAL",
  uiPreset: "STANDARD",
  configVersion: 0,
  capabilities: EMPTY_CAPABILITIES,
};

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
    updateLotCapabilitiesLive,
  } = useControlRole();
  const [lots, setLots] = useState<ParkingLotItem[]>([]);
  const [governanceByLot, setGovernanceByLot] = useState<Record<string, LotGovernanceRecord>>({});
  const [selectedLotId, setSelectedLotId] = useState<string>("");
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const [filterState, setFilterState] = useState<string>("ALL");
  const [plateQuery, setPlateQuery] = useState("");
  const [panel, setPanel] = useState<WorkspacePanel>("sessions");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [saving, setSaving] = useState(false);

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

  useEffect(() => {
    if (!backendConnected || liveLots.length === 0) {
      setLots([]);
      setGovernanceByLot({});
      setSelectedLotId("");
      setReason("");
      setFeedback(null);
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
    const mappedGov: Record<string, LotGovernanceRecord> = {};
    for (const l of liveLots) {
      const caps = {} as Record<CapabilityKey, boolean>;
      for (const item of CAPABILITY_ITEMS) {
        caps[item.key] = Boolean(l.capabilities[item.key]);
      }
      mappedGov[l.id] = {
        lotType: l.lotType,
        operatingMode: l.operatingMode === "SEMI_AUTOMATED" ? "SEMI_AUTO" : l.operatingMode,
        uiPreset: l.uiPreset,
        configVersion: l.configVersion,
        capabilities: caps,
      };
    }
    setLots(mappedLots);
    setGovernanceByLot(mappedGov);
    setSelectedLotId((prev) => (prev && mappedLots.some((m) => m.id === prev) ? prev : mappedLots[0]!.id));
  }, [backendConnected, liveLots]);

  const selectedLot = backendConnected && liveLots.length > 0
    ? lots.find((l) => l.id === selectedLotId) ?? lots[0] ?? null
    : null;
  const currentConfig = selectedLot ? (governanceByLot[selectedLot.id] ?? EMPTY_GOVERNANCE) : EMPTY_GOVERNANCE;

  const [draftLotType, setDraftLotType] = useState<LotType>(currentConfig.lotType);
  const [draftMode, setDraftMode] = useState<OperatingMode>(currentConfig.operatingMode);
  const [draftPreset, setDraftPreset] = useState<UiPresetOption>(currentConfig.uiPreset);
  const [draftCaps, setDraftCaps] = useState<Record<CapabilityKey, boolean>>(
    currentConfig.capabilities
  );

  useEffect(() => {
    if (!selectedLot) return;
    const cfg = governanceByLot[selectedLot.id];
    if (!cfg) return;
    setDraftLotType(cfg.lotType);
    setDraftMode(cfg.operatingMode);
    setDraftPreset(cfg.uiPreset);
    setDraftCaps({ ...cfg.capabilities });
  }, [selectedLot, governanceByLot]);

  const canModifyGovernance = role === "SYS_ADMIN" && Boolean(selectedLot) && backendConnected;
  const canViewGovernance = role === "SYS_ADMIN" || role === "SYS_SUPPORT";

  function handleSelectLot(lotId: string) {
    setSelectedLotId(lotId);
    const nextCfg = governanceByLot[lotId];
    if (nextCfg) {
      setDraftLotType(nextCfg.lotType);
      setDraftMode(nextCfg.operatingMode);
      setDraftPreset(nextCfg.uiPreset);
      setDraftCaps({ ...nextCfg.capabilities });
    }
    setReason("");
    setFeedback(null);
  }

  function handleToggleCapability(key: CapabilityKey) {
    if (!canModifyGovernance) return;
    setDraftCaps((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
    setFeedback(null);
  }

  async function handleSaveLotGovernance() {
    if (!selectedLot) return;
    if (!canModifyGovernance) {
      setFeedback({
        tone: "error",
        text: "Chỉ Quản trị hệ thống mới có quyền cập nhật mô hình và khả năng vận hành của bãi xe.",
      });
      return;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 5) {
      setFeedback({
        tone: "error",
        text: "Vui lòng nhập lý do thay đổi tối thiểu 5 ký tự để lưu vào nhật ký kiểm toán.",
      });
      return;
    }

    if (!backendConnected || saving) return;
    setSaving(true);
    try {
      const apiMode = draftMode === "SEMI_AUTO" ? "SEMI_AUTOMATED" : draftMode;
      const result = await updateLotCapabilitiesLive(selectedLot.id, currentConfig.configVersion, {
        lotType: draftLotType,
        operatingMode: apiMode,
        uiPreset: draftPreset,
        capabilities: { ...draftCaps },
        reason: trimmedReason,
      });
      if (!result.ok) {
        setFeedback({ tone: "error", text: result.message });
        return;
      }
      setReason("");
      setFeedback({ tone: "success", text: result.message });
    } catch {
      setFeedback({ tone: "error", text: "Chưa xác nhận được kết quả lưu. Hãy tải lại cấu hình để kiểm tra." });
    } finally {
      setSaving(false);
    }
  }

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

  const enabledCount = CAPABILITY_ITEMS.filter((item) => draftCaps[item.key]).length;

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
          const cfg = governanceByLot[lot.id];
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
                  {cfg ? <StatusBadge tone="info">v{cfg.configVersion}</StatusBadge> : null}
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
      <section className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Sliders className="mt-0.5 h-5 w-5 shrink-0 text-primary-blue" aria-hidden="true" />
            <div>
              <h2 className="font-title text-base font-semibold text-primary-navy">
                Quản trị mô hình bãi & Khả năng vận hành
              </h2>
              <p className="text-xs text-text-secondary">
                Phê duyệt loại hình bãi, chế độ vận hành và bật/tắt khả năng có kiểm soát phiên bản
                và nhật ký kiểm toán
              </p>
            </div>
          </div>
          {selectedLot ? <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="info">Phiên bản v{currentConfig.configVersion}</StatusBadge>
            <StatusBadge tone="success">
              {enabledCount}/{CAPABILITY_ITEMS.length} khả năng bật
            </StatusBadge>
          </div> : null}
        </div>

        {role === "SYS_SUPPORT" ? (
          <AlertBanner tone="info">
            Vai trò CSKH chỉ được kiểm tra cấu hình bãi xe ở chế độ chỉ đọc; chỉ Quản trị hệ thống
            được phép lưu thay đổi.
          </AlertBanner>
        ) : null}

        {role === "SYS_ACCOUNTANT" ? (
          <AlertBanner tone="warning">
            Vai trò Kế toán nền tảng không có quyền xem chi tiết vận hành kỹ thuật hoặc chỉnh sửa
            cấu hình bãi xe.
          </AlertBanner>
        ) : null}

        {canViewGovernance && !selectedLot ? <AlertBanner tone="warning">Chưa xác nhận bãi xe. Không thể chỉnh cấu hình khi dữ liệu chưa tải.</AlertBanner> : null}
        {canViewGovernance && selectedLot ? (
          <>
            <div className="flex items-start gap-2 rounded-lg border border-primary-blue/20 bg-primary-blue/5 p-3 text-xs text-text-main">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-blue" aria-hidden="true" />
              <span>
                Tắt khả năng vận hành của bãi xe không xóa dữ liệu phiên cũ và không làm gián đoạn
                luồng thanh toán hoặc xuất bãi của các xe đang ở trong bãi.
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-primary-navy">Bãi xe đang cấu hình</span>
                <select
                  value={selectedLot?.id ?? ""}
                  onChange={(e) => handleSelectLot(e.target.value)}
                  aria-label="Chọn bãi xe cần cấu hình"
                  className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main"
                >
                  {lots.map((lot) => (
                    <option key={lot.id} value={lot.id}>
                      {lot.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-primary-navy">Loại hình bãi</span>
                <select
                  value={draftLotType}
                  disabled={!canModifyGovernance}
                  onChange={(e) => setDraftLotType(e.target.value as LotType)}
                  aria-label="Chọn loại hình bãi xe"
                  className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle"
                >
                  {(Object.keys(LOT_TYPE_LABELS) as LotType[]).map((type) => (
                    <option key={type} value={type}>
                      {LOT_TYPE_LABELS[type]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-primary-navy">Chế độ vận hành</span>
                <select
                  value={draftMode}
                  disabled={!canModifyGovernance}
                  onChange={(e) => setDraftMode(e.target.value as OperatingMode)}
                  aria-label="Chọn chế độ vận hành bãi xe"
                  className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle"
                >
                  {(Object.keys(OPERATING_MODE_LABELS) as OperatingMode[]).map((mode) => (
                    <option key={mode} value={mode}>
                      {OPERATING_MODE_LABELS[mode]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-xs">
                <span className="font-semibold text-primary-navy">Mức giao diện</span>
                <select
                  value={draftPreset}
                  disabled={!canModifyGovernance}
                  onChange={(e) => setDraftPreset(e.target.value as UiPresetOption)}
                  aria-label="Chọn mức giao diện vận hành"
                  className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle"
                >
                  {(Object.keys(UI_PRESET_LABELS) as UiPresetOption[]).map((preset) => (
                    <option key={preset} value={preset}>
                      {UI_PRESET_LABELS[preset]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {CAPABILITY_ITEMS.map((item) => {
                const enabled = draftCaps[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-start justify-between gap-2.5 rounded-lg border p-3 ${
                      enabled
                        ? "border-primary-blue/40 bg-primary-blue/5"
                        : "border-border-default bg-surface"
                    } ${canModifyGovernance ? "cursor-pointer" : "cursor-not-allowed opacity-75"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-primary-navy">{item.label}</div>
                      <div className="text-xs text-text-secondary">{item.hint}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={!canModifyGovernance}
                      onChange={() => handleToggleCapability(item.key)}
                      aria-label={`Khả năng ${item.label}`}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-primary-blue"
                    />
                  </label>
                );
              })}
            </div>

            <div className="flex flex-col gap-3 border-t border-border-default pt-4 sm:flex-row sm:items-end">
              <label className="flex flex-1 flex-col gap-1 text-xs">
                <span className="font-semibold text-primary-navy">
                  Lý do phê duyệt / điều chỉnh cấu hình *
                </span>
                <input
                  type="text"
                  value={reason}
                  disabled={!canModifyGovernance}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Nhập lý do cập nhật cấu hình để lưu vào nhật ký kiểm toán..."
                  className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle"
                />
              </label>
              <button
                type="button"
                disabled={!canModifyGovernance || saving}
                onClick={handleSaveLotGovernance}
                className="min-h-[40px] shrink-0 rounded-md bg-primary-navy px-4 text-sm font-semibold text-white hover:bg-primary-navy/90 disabled:cursor-not-allowed disabled:bg-border-strong disabled:text-text-secondary"
              >
                {saving ? "Đang lưu…" : "Lưu cấu hình bãi xe"}
              </button>
            </div>

            {feedback ? (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                  feedback.tone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                    : "border-rose-200 bg-rose-50 text-rose-800"
                }`}
              >
                {feedback.tone === "success" ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span>{feedback.text}</span>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      )}
    </ControlShell>
  );
}
