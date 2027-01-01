"use client";

// SRS Traceability: A02 (Facility Info & Gate Config), A36-A42 (Settings & Capability Setup), V31-01, BE-04, BR31-09
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { AlertBanner, CapacityBar, StatusBadge } from "@smartpark/ui";
import { CheckCircle2, History, Info, ShieldAlert, Sliders } from "lucide-react";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner, type PartnerLot } from "@/providers/PartnerContext";
import { lotTypeLabel, lotRoleLabel } from "../types/lot-capacity-read";

const PartnerLocationMapSection = dynamic(
  () => import("@/features/lot/components/PartnerLocationMapSection").then((mod) => mod.PartnerLocationMapSection),
  { ssr: false }
);

import { capabilityMap, type CapabilityKey, type CapabilityUpdate } from "../types/lot-capability-state";

type UiPresetOption = "LITE" | "STANDARD" | "ADVANCED";

interface CapabilityMeta {
  key: CapabilityKey;
  label: string;
  description: string;
  group: "Cổng & Kiểm soát" | "Khách hàng & Cư dân" | "Thanh toán & Thiết bị";
}

interface ConfigDraft {
  scopeKey: string;
  version: number;
  update: CapabilityUpdate;
}
interface ConfigAuditItem {
  id: string;
  scopeKey: string;
  lotName: string;
  version: number;
  reason: string;
  summary: string;
}
const CAPABILITY_CATALOG: CapabilityMeta[] = [
  {
    key: "MANUAL_ENTRY",
    label: "Ghi nhận vào/ra thủ công",
    description: "Cho phép nhân viên nhập biển số trực tiếp tại cổng không cần cảm biến",
    group: "Cổng & Kiểm soát",
  },
  {
    key: "QR_SCAN",
    label: "Quét mã QR / SmartID",
    description: "Quét mã QR động từ ứng dụng khách hàng hoặc phiếu gửi xe",
    group: "Cổng & Kiểm soát",
  },
  {
    key: "PHOTO_CAPTURE",
    label: "Chụp ảnh bằng chứng vào/ra",
    description: "Lưu ảnh xe và biển số khi đối soát vào/ra và giải quyết ngoại lệ",
    group: "Cổng & Kiểm soát",
  },
  {
    key: "MULTI_GATE",
    label: "Vận hành nhiều làn cổng",
    description: "Quản lý tách biệt nhiều cổng vào/ra đồng thời cho bãi quy mô lớn",
    group: "Cổng & Kiểm soát",
  },
  {
    key: "RESIDENT_MANAGEMENT",
    label: "Quản lý cư dân & Hộ gia đình",
    description: "Duyệt liên kết căn hộ, định mức xe miễn phí và danh sách cư dân",
    group: "Khách hàng & Cư dân",
  },
  {
    key: "MONTHLY_PASS",
    label: "Vé tháng & Gia hạn định kỳ",
    description: "Phát hành gói vé tháng theo loại phương tiện và nhắc hạn tự động",
    group: "Khách hàng & Cư dân",
  },
  {
    key: "GUEST_PARKING",
    label: "Đón khách vãng lai",
    description: "Cho phép khách chưa có tài khoản gửi xe bằng mã QR giấy hoặc biển số",
    group: "Khách hàng & Cư dân",
  },
  {
    key: "RESERVATION",
    label: "Đặt chỗ trước theo sức chứa",
    description: "Giữ suất theo hạn mức đặt trước khi bãi còn chỗ trống khả dụng",
    group: "Khách hàng & Cư dân",
  },
  {
    key: "SHIFT_MANAGEMENT",
    label: "Bàn giao ca & Đối soát quỹ ca",
    description: "Mở ca, chốt tiền mặt cuối ca và kiểm tra chênh lệch giao ca",
    group: "Khách hàng & Cư dân",
  },
  {
    key: "CASH_PAYMENT",
    label: "Thu phí tiền mặt tại cổng",
    description: "Ghi nhận thu tiền mặt có làm tròn theo bước giá và sổ quỹ ca",
    group: "Thanh toán & Thiết bị",
  },
  {
    key: "WALLET_PAYMENT",
    label: "Thanh toán Ví SmartPark / QR chuyển khoản",
    description: "Trừ phí không tiền mặt tự động hoặc quét mã thanh toán nhanh",
    group: "Thanh toán & Thiết bị",
  },
  {
    key: "ALPR",
    label: "Nhận diện biển số tự động (ALPR)",
    description: "Kết nối camera đọc biển số tự động, hỗ trợ dự phòng thủ công khi lỗi",
    group: "Thanh toán & Thiết bị",
  },
  {
    key: "AUTO_BARRIER",
    label: "Điều khiển barrier tự động",
    description: "Mở cần chắn tự động sau khi hoàn tất xác thực vào hoặc thanh toán ra",
    group: "Thanh toán & Thiết bị",
  },
];

const CAPABILITY_GROUPS: CapabilityMeta["group"][] = [
  "Cổng & Kiểm soát",
  "Khách hàng & Cư dân",
  "Thanh toán & Thiết bị",
];

const PRESET_LABELS: Record<UiPresetOption, string> = {
  LITE: "Tinh gọn (ưu tiên thao tác nhanh)",
  STANDARD: "Tiêu chuẩn (đầy đủ nghiệp vụ bãi)",
  ADVANCED: "Nâng cao (nhiều cổng & thiết bị tự động)",
};

const displayMode = (mode: CapabilityUpdate["operatingMode"]): PartnerLot["mode"] =>
  mode === "AUTOMATED" ? "Tự động" : mode === "SEMI_AUTOMATED" ? "Bán tự động" : "Thủ công";
const serverMode = (mode: PartnerLot["mode"]): CapabilityUpdate["operatingMode"] =>
  mode === "Tự động" ? "AUTOMATED" : mode === "Bán tự động" ? "SEMI_AUTOMATED" : "MANUAL";

export default function PartnerSettingsPage() {
  const { currentLot, selectedLotId, currentUser, role, backendConnected, offlineMode, loadState,
    liveCapabilities, capabilitiesConfirmed, gateWorkspaceRevision, reloadCapabilities, updateCapabilitiesLive } = usePartner();
  const scopeKey = JSON.stringify([currentUser?.userId, selectedLotId, role, gateWorkspaceRevision]);
  const activeScope = useRef(scopeKey);activeScope.current = scopeKey;
  const permitted = backendConnected && !offlineMode && loadState.lots === "ready" && selectedLotId &&
    currentLot.id === selectedLotId && currentUser?.grants.some(g => g.lotId === selectedLotId && g.role === role) &&
    (role === "OWNER" || role === "MANAGER");
  const savedConfig = permitted && capabilitiesConfirmed && liveCapabilities?.lotId === selectedLotId ? liveCapabilities : null;
  const [draftRecord,setDraftRecord] = useState<ConfigDraft|null>(null);
  const draft = draftRecord?.scopeKey === scopeKey ? draftRecord : null;
  const [feedback,setFeedback] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [history,setHistory] = useState<ConfigAuditItem[]>([]);
  const [busyKey,setBusyKey] = useState<string|null>(null);
  const pending = useRef(new Set<string>());
  const busy = busyKey === scopeKey;

  useEffect(() => {
    if (!savedConfig) return;
    setDraftRecord(previous => previous?.scopeKey === scopeKey && previous.version === savedConfig.configVersion
      ? previous : { scopeKey, version: savedConfig.configVersion,
        update: { operatingMode: savedConfig.operatingMode, uiPreset: savedConfig.uiPreset,
          capabilities: capabilityMap(savedConfig), reason: "" } });
  }, [scopeKey, savedConfig]);
  useEffect(() => { setFeedback(null); }, [scopeKey]);

  const canEdit = Boolean(role === "OWNER" && savedConfig && draft && draft.version === savedConfig.configVersion && !busy);
  const draftMode = draft ? displayMode(draft.update.operatingMode) : "Thủ công";
  const draftPreset = draft?.update.uiPreset ?? "STANDARD";
  const draftCapabilities = draft?.update.capabilities;
  const reason = draft?.update.reason ?? "";
  const enabledCount = savedConfig?.capabilities.filter(item => item.enabled).length;
  const scopedHistory = history.filter(item => item.scopeKey === scopeKey);
  function updateDraft(change: Partial<CapabilityUpdate>) {
    if (!canEdit) return;
    setDraftRecord(previous => previous?.scopeKey === scopeKey ? { ...previous, update: { ...previous.update, ...change } } : previous);
    setFeedback(null);
  }
  function toggleCapability(key: CapabilityKey) {
    if (canEdit && draftCapabilities) updateDraft({ capabilities: { ...draftCapabilities, [key]: !draftCapabilities[key] } });
  }
  function handleResetDraft() {
    if (!savedConfig || !canEdit) return;
    setDraftRecord({ scopeKey, version: savedConfig.configVersion, update: { operatingMode: savedConfig.operatingMode,
      uiPreset: savedConfig.uiPreset, capabilities: capabilityMap(savedConfig), reason: "" } });
    setFeedback({ tone: "info", text: "Đã bỏ thay đổi bản nháp; chưa gửi yêu cầu lưu." });
  }
  async function handleReloadConfiguration() {
    if (busy || !permitted) return;
    setFeedback(null);
    await reloadCapabilities();
  }
  async function handleSaveConfiguration() {
    if (!canEdit || !draft || !savedConfig || !currentUser || pending.current.has(scopeKey)) return;
    const trimmedReason = draft.update.reason.trim();
    if (trimmedReason.length < 5 || trimmedReason.length > 300) {
      setFeedback({ tone: "error", text: "Nhập lý do thay đổi cấu hình từ 5 đến 300 ký tự." });
      return;
    }
    pending.current.add(scopeKey);setBusyKey(scopeKey);setFeedback(null);
    try {
      const outcome = await updateCapabilitiesLive({ lotId: selectedLotId, operatorId: currentUser.userId, role: "OWNER",
        expectedVersion: savedConfig.configVersion }, { ...draft.update, reason: trimmedReason });
      if (activeScope.current !== scopeKey) return;
      const receipt = outcome.data;
      if (!outcome.ok || !receipt) {
        setFeedback({ tone: "error", text: outcome.message });
        return;
      }
      setHistory(previous => [{ id: `${receipt.lotId}:${receipt.configVersion}`, scopeKey,
        lotName: receipt.lotName, version: receipt.configVersion, reason: trimmedReason,
        summary: `Chế độ: ${displayMode(receipt.operatingMode)} • Giao diện: ${PRESET_LABELS[receipt.uiPreset]} • ${receipt.capabilities.filter(c => c.enabled).length}/${CAPABILITY_CATALOG.length} khả năng bật` }, ...previous]);
      setDraftRecord({ scopeKey, version: receipt.configVersion, update: { operatingMode: receipt.operatingMode,
        uiPreset: receipt.uiPreset, capabilities: capabilityMap(receipt), reason: "" } });
      setFeedback({ tone: "success", text: outcome.message });
    } finally {
      pending.current.delete(scopeKey);
      setBusyKey(previous => previous === scopeKey ? null : previous);
    }
  }

  return (
    <PartnerShell title="Thiết lập bãi xe & Khả năng vận hành">
      {role === "GUARD" ? (
        <AlertBanner tone="warning">
          Vai trò Bảo vệ trực cổng không có quyền chỉnh sửa cấu hình bãi xe hoặc bật/tắt khả năng vận
          hành; chỉ Chủ bãi được phép lưu thay đổi.
        </AlertBanner>
      ) : null}

      {role === "MANAGER" ? (
        <AlertBanner tone="info">
          Vai trò Quản lý chỉ được xem cấu hình khả năng vận hành hiện tại của bãi; chỉ Chủ bãi được
          quyền lưu thay đổi cấu hình mô hình và năng lực bãi xe.
        </AlertBanner>
      ) : null}

      <section className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-title text-section-title text-text-main">{currentLot.name}</h2>
            <p className="text-sm text-text-secondary">
              Cấu hình sức chứa tổng và kiểm soát đồng thời theo phiên bản cấu hình
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone="info">{savedConfig ? `Phiên bản cấu hình v${savedConfig.configVersion}` : "Chưa xác nhận phiên bản cấu hình"}</StatusBadge>
            {savedConfig && <StatusBadge tone="success">{enabledCount}/{CAPABILITY_CATALOG.length} khả năng bật</StatusBadge>}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-lg bg-surface-subtle p-3">
            <div className="text-text-secondary">Loại hình bãi</div>
            <div className="mt-0.5 font-semibold text-text-main">{savedConfig ? lotTypeLabel(savedConfig.lotType) ?? "Chưa xác nhận" : "Chưa xác nhận"}</div>
            <div className="mt-1 text-xs text-text-secondary">
              Thay đổi loại hình bãi do Quản trị hệ thống phê duyệt
            </div>
          </div>
          <div className="rounded-lg bg-surface-subtle p-3">
            <div className="text-text-secondary">Chế độ vận hành hiện tại</div>
            <div className="mt-0.5 font-semibold text-text-main">{savedConfig ? displayMode(savedConfig.operatingMode) : "Chưa xác nhận"}</div>
            <div className="mt-1 text-xs text-text-secondary">
              Tách biệt vai trò nhân sự và năng lực bãi
            </div>
          </div>
          <div className="rounded-lg bg-surface-subtle p-3" data-lot-role>
            <div className="text-text-secondary">Quyền tại bãi</div>
            <div className="mt-0.5 font-semibold text-text-main">{savedConfig ? lotRoleLabel(role) ?? "Chưa xác nhận" : "Chưa xác nhận"}</div>
            <div className="mt-1 text-xs text-text-secondary">Vai trò được cấp cho tài khoản tại bãi này</div>
          </div>
          <div className="rounded-lg bg-surface-subtle p-3">
            <div className="text-text-secondary">Cơ chế quản lý chỗ</div>
            <div className="mt-0.5 font-semibold text-text-main">
              Theo sức chứa tổng (không chia ô đỗ)
            </div>
            <div className="mt-1 text-xs text-text-secondary">
              Còn trống = Sức chứa − Đang gửi − Đang giữ chỗ
            </div>
          </div>
        </div>
        <CapacityBar snapshot={currentLot} />
      </section>

      <section className="flex flex-col gap-5 rounded-xl border border-border-default bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sliders className="h-5 w-5 text-primary" aria-hidden="true" />
            <div>
              <h2 className="font-title text-section-title text-text-main">
                Cấu hình chế độ & Khả năng vận hành bãi xe
              </h2>
              <p className="text-sm text-text-secondary">
                Điều chỉnh chế độ vận hành, giao diện làm việc và các khả năng được bật cho bãi
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!permitted || busy || loadState.capabilities === "loading"} onClick={() => void handleReloadConfiguration()}
              className="min-h-11 rounded-lg border border-border-strong bg-surface px-3.5 text-sm font-semibold disabled:opacity-50">
              Tải lại cấu hình
            </button>
            {canEdit && <button type="button" onClick={handleResetDraft} className="min-h-11 rounded-lg border px-3.5 text-sm">Bỏ bản nháp</button>}
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-lg border border-primary/20 bg-primary/5 p-3.5 text-sm text-text-main">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p>
            <strong>Cam kết an toàn vận hành:</strong> Tắt một khả năng vận hành không xóa dữ liệu
            lịch sử và không chặn các phương tiện đang gửi trong bãi hoàn tất thanh toán và xuất bãi.
          </p>
        </div>

        {!savedConfig && <p role="status" className="rounded-lg bg-surface-subtle p-3 text-sm text-text-secondary">
          {loadState.capabilities === "loading" ? "Đang tải cấu hình bãi xe…"
            : !backendConnected || offlineMode ? "Không thể xác nhận cấu hình khi chưa kết nối hoặc đang ngoại tuyến."
            : loadState.capabilities === "forbidden" || role === "GUARD" ? "Bạn chưa có quyền xem cấu hình bãi xe."
            : "Chưa xác nhận cấu hình bãi xe. Vui lòng tải lại."}
          {draft && " Bản nháp được giữ lại nhưng chưa thể lưu."}
        </p>}
        {draft && draftCapabilities ? <>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-text-main">Chế độ vận hành cổng</span>
            <select
              value={draftMode}
              disabled={!canEdit}
              onChange={(e) => updateDraft({ operatingMode: serverMode(e.target.value as PartnerLot["mode"]) })}
              aria-label="Chọn chế độ vận hành cổng"
              className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-text-secondary"
            >
              <option value="Thủ công">Thủ công (không cần phần cứng barrier/camera)</option>
              <option value="Bán tự động">Bán tự động (kết hợp QR/camera hỗ trợ)</option>
              <option value="Tự động">Tự động (ALPR & barrier điều khiển tự động)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-text-main">Mức giao diện làm việc</span>
            <select
              value={draftPreset}
              disabled={!canEdit}
              onChange={(e) => updateDraft({ uiPreset: e.target.value as UiPresetOption })}
              aria-label="Chọn mức giao diện làm việc"
              className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle disabled:text-text-secondary"
            >
              {(Object.keys(PRESET_LABELS) as UiPresetOption[]).map((preset) => (
                <option key={preset} value={preset}>
                  {PRESET_LABELS[preset]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-5">
          {CAPABILITY_GROUPS.map((groupName) => {
            const items = CAPABILITY_CATALOG.filter((item) => item.group === groupName);
            return (
              <div key={groupName} className="flex flex-col gap-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-text-secondary">
                  {groupName}
                </h3>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {items.map((item) => {
                    const checked = draftCapabilities[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 transition-colors ${
                          checked
                            ? "border-primary/40 bg-primary/5"
                            : "border-border-default bg-surface"
                        } ${!canEdit ? "cursor-not-allowed opacity-75" : "hover:border-primary/60"}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-text-main">{item.label}</div>
                          <p className="mt-0.5 text-xs text-text-secondary">{item.description}</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canEdit}
                          onChange={() => toggleCapability(item.key)}
                          aria-label={item.label}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-col gap-3 border-t border-border-default pt-4">
          <label className="flex flex-col gap-1.5 text-sm">
            <span className="font-semibold text-text-main">
              Lý do thay đổi cấu hình <span className="text-danger">*</span>
            </span>
            <input
              type="text"
              value={reason}
              disabled={!canEdit}
              onChange={(e) => updateDraft({ reason: e.target.value })}
              maxLength={300}
              placeholder="Ví dụ: Bật đặt chỗ trước cho cuối tuần hoặc tạm tắt thu tiền mặt tại cổng chính..."
              className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm text-text-main disabled:cursor-not-allowed disabled:bg-surface-subtle"
            />
          </label>

          {feedback ? (
            <div
              role="status"
              className={`flex items-start gap-2 rounded-lg border p-3 text-sm ${
                feedback.tone === "success"
                  ? "border-success/30 bg-success/10 text-text-main"
                  : feedback.tone === "error"
                    ? "border-danger/30 bg-danger/10 text-danger"
                    : "border-primary/30 bg-primary/5 text-text-main"
              }`}
            >
              {feedback.tone === "success" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{feedback.text}</span>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-text-secondary">
              {savedConfig ? `Đối chiếu phiên bản v${savedConfig.configVersion} trước khi lưu.` : "Chưa xác nhận phiên bản để lưu."}
            </span>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => void handleSaveConfiguration()}
              className="min-h-[44px] rounded-lg bg-primary px-5 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-border-strong disabled:text-text-secondary"
            >
              {busy ? "Đang lưu cấu hình…" : "Lưu cấu hình khả năng vận hành"}
            </button>
          </div>
        </div>
        </> : null}
      </section>

      <PartnerLocationMapSection />

      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-6">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" aria-hidden="true" />
          <h2 className="font-title text-section-title text-text-main">
            Lịch sử thay đổi cấu hình bãi
          </h2>
        </div>
        <div className="flex flex-col gap-2.5">
          {scopedHistory.length === 0 ? (
            <p className="rounded-lg border border-border-default bg-surface-subtle p-4 text-sm text-text-secondary">
              Chưa có lần lưu nào được máy chủ xác nhận trong phiên làm việc của bãi này.
            </p>
          ) : null}
          {scopedHistory.map((item) => (
            <div
              key={item.id}
              className="flex flex-col gap-1 rounded-lg border border-border-default bg-surface-subtle p-3.5 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-text-main">
                  {item.lotName} • Phiên bản v{item.version}
                </div>
                <span className="text-xs text-text-secondary">
                  Máy chủ xác nhận
                </span>
              </div>
              <p className="text-text-main">Lý do: {item.reason}</p>
              <p className="text-xs text-text-secondary">{item.summary}</p>
            </div>
          ))}
        </div>
      </section>
    </PartnerShell>
  );
}
