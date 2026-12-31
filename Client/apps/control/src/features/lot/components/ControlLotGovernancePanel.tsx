"use client";

import { useEffect, useRef, useState } from "react";
import { AlertBanner, StatusBadge, type LotType, type OperatingMode } from "@smartpark/ui";
import { Info, Sliders } from "lucide-react";
import { useControlRole } from "@/providers/RoleContext";
import { governanceFlags, type CapabilityKey, type GovernanceSnapshot, type GovernanceUpdate } from "@/features/lot/types/control-lot-governance";

type UiPresetOption = GovernanceUpdate["uiPreset"];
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

export const LOT_TYPE_LABELS: Record<LotType, string> = {
  HOUSEHOLD: "Hộ gia đình",
  MINI_APARTMENT: "Chung cư mini",
  RESIDENTIAL: "Chung cư / Khu dân cư",
  OFFICE: "Tòa nhà văn phòng",
  COMMERCIAL: "Thương mại / Trung tâm",
  PUBLIC: "Bãi công cộng",
};

export const OPERATING_MODE_LABELS: Record<OperatingMode, string> = {
  MANUAL: "Thủ công",
  SEMI_AUTO: "Bán tự động",
  AUTOMATED: "Tự động",
};

const UI_PRESET_LABELS: Record<UiPresetOption, string> = {
  LITE: "Tinh gọn",
  STANDARD: "Tiêu chuẩn",
  ADVANCED: "Nâng cao",
};


interface Props {
  lots: { id: string; name: string }[];
  lotId: string;
  onSelectLot: (id: string) => void;
}

export function ControlLotGovernancePanel({ lots, lotId, onSelectLot }: Props) {
  const { role, backendConnected, lotGovernance, readLotGovernance, clearLotGovernance, updateLotCapabilitiesLive } = useControlRole();
  const mounted = useRef(false), savingRef = useRef(false);
  const [editing, setEditing] = useState<{ snapshot: GovernanceSnapshot; update: GovernanceUpdate } | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const canView = role === "SYS_ADMIN" || role === "SYS_SUPPORT";
  const currentRead = lotGovernance.lotId === lotId ? lotGovernance : null;
  const snapshot = backendConnected && canView && currentRead?.status === "ready" ? currentRead.snapshot : null;
  // Never authorize a draft from an earlier version, lot, role or session.
  const draft = editing && editing.snapshot === snapshot ? editing.update : null;
  const canEdit = Boolean(snapshot && draft && role === "SYS_ADMIN" && !saving);

  useEffect(() => {
    mounted.current = true;
    if (backendConnected && canView && lotId) void readLotGovernance(lotId);
    return () => { mounted.current = false; clearLotGovernance(); };
  }, [backendConnected, canView, lotId, readLotGovernance, clearLotGovernance]);
  useEffect(() => {
    setEditing(snapshot ? { snapshot, update: { lotType: snapshot.lotType, operatingMode: snapshot.operatingMode,
      uiPreset: snapshot.uiPreset, capabilities: governanceFlags(snapshot), reason: "" } } : null);
  }, [snapshot]);

  function update(change: Partial<GovernanceUpdate>) {
    if (!canEdit) return;
    setEditing(previous => previous ? { ...previous, update: { ...previous.update, ...change } } : null);
    setFeedback(null);
  }
  function reload() {
    if (savingRef.current || !lotId) return;
    setFeedback(null);
    void readLotGovernance(lotId);
  }
  async function save() {
    if (!snapshot || !draft || !canEdit || savingRef.current) return;
    const reason = draft.reason.trim();
    if (reason.length < 5 || reason.length > 300) {
      setFeedback({ tone: "error", text: "Vui lòng nhập lý do từ 5 đến 300 ký tự." });
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const result = await updateLotCapabilitiesLive(lotId, snapshot.configVersion, { ...draft, reason });
      if (mounted.current) setFeedback({ tone: result.ok ? "success" : "error", text: result.message });
    } catch {
      if (mounted.current) setFeedback({ tone: "error", text: "Chưa xác nhận được kết quả lưu. Hãy tải lại cấu hình." });
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <section className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-3 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-2.5"><Sliders className="mt-0.5 h-5 w-5 shrink-0 text-primary-blue" aria-hidden="true" />
        <div><h2 className="font-title text-base font-semibold text-primary-navy">Quản trị mô hình bãi & Khả năng vận hành</h2>
          <p className="text-xs text-text-secondary">Phê duyệt loại hình bãi, chế độ vận hành và bật/tắt khả năng có kiểm soát phiên bản và nhật ký kiểm toán</p></div>
      </div>
      {snapshot ? <div className="flex flex-wrap items-center gap-2"><StatusBadge tone="info">Phiên bản v{snapshot.configVersion}</StatusBadge><StatusBadge tone="success">{snapshot.capabilities.filter(c => c.enabled).length}/{CAPABILITY_ITEMS.length} khả năng bật</StatusBadge></div> : null}
    </div>
    {role === "SYS_SUPPORT" && <AlertBanner tone="info">Vai trò CSKH chỉ được kiểm tra cấu hình bãi xe ở chế độ chỉ đọc; chỉ Quản trị hệ thống được phép lưu thay đổi.</AlertBanner>}
    {!canView && <AlertBanner tone="warning">Vai trò Kế toán nền tảng không có quyền xem chi tiết vận hành kỹ thuật hoặc chỉnh sửa cấu hình bãi xe.</AlertBanner>}
    {canView && !lotId && <AlertBanner tone="warning">Chưa xác nhận bãi xe. Không thể chỉnh cấu hình khi dữ liệu chưa tải.</AlertBanner>}
    {canView && lotId && <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs"><span className="font-semibold text-primary-navy">Bãi xe đang cấu hình</span>
          <select value={lotId} onChange={e => onSelectLot(e.target.value)} aria-label="Chọn bãi xe cần cấu hình" className="min-h-[40px] min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text-main">
            {lots.map(lot => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
          </select></label>
        <button type="button" onClick={reload} disabled={saving || currentRead?.status === "loading" || !backendConnected} className="min-h-[40px] rounded-md border border-border-strong bg-surface px-4 text-sm font-semibold text-primary-navy disabled:opacity-50">Tải lại cấu hình</button>
      </div>
      {!snapshot ? <AlertBanner tone={currentRead?.status === "forbidden" ? "warning" : "info"}>
        {currentRead?.status === "loading" ? "Đang tải cấu hình bãi đã chọn…" : currentRead?.status === "forbidden" ? "Chưa xác nhận quyền xem cấu hình. Hãy kiểm tra phiên đăng nhập và tải lại." : "Chưa xác nhận phiên bản cấu hình. Hãy tải lại trước khi chỉnh sửa."}
      </AlertBanner> : null}
      {snapshot && draft && <>
        <div className="flex items-start gap-2 rounded-lg border border-primary-blue/20 bg-primary-blue/5 p-3 text-xs text-text-main"><Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-blue" aria-hidden="true" />Tắt khả năng vận hành của bãi xe không xóa dữ liệu phiên cũ và không làm gián đoạn luồng thanh toán hoặc xuất bãi của các xe đang ở trong bãi.</div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex flex-col gap-1 text-xs"><span className="font-semibold text-primary-navy">Loại hình bãi</span><select value={draft.lotType} disabled={!canEdit} onChange={e => update({ lotType: e.target.value as LotType })} aria-label="Chọn loại hình bãi xe" className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm disabled:opacity-70">{Object.entries(LOT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="flex flex-col gap-1 text-xs"><span className="font-semibold text-primary-navy">Chế độ vận hành</span><select value={draft.operatingMode} disabled={!canEdit} onChange={e => update({ operatingMode: e.target.value as GovernanceUpdate["operatingMode"] })} aria-label="Chọn chế độ vận hành bãi xe" className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm disabled:opacity-70"><option value="MANUAL">Thủ công</option><option value="SEMI_AUTOMATED">Bán tự động</option><option value="AUTOMATED">Tự động</option></select></label>
          <label className="flex flex-col gap-1 text-xs"><span className="font-semibold text-primary-navy">Mức giao diện</span><select value={draft.uiPreset} disabled={!canEdit} onChange={e => update({ uiPreset: e.target.value as UiPresetOption })} aria-label="Chọn mức giao diện vận hành" className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm disabled:opacity-70">{Object.entries(UI_PRESET_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">{CAPABILITY_ITEMS.map(item => {
          const enabled = draft.capabilities[item.key];
          return <label key={item.key} className={`flex items-start justify-between gap-2.5 rounded-lg border p-3 ${enabled ? "border-primary-blue/40 bg-primary-blue/5" : "border-border-default bg-surface"} ${canEdit ? "cursor-pointer" : "cursor-not-allowed opacity-75"}`}><div className="min-w-0 flex-1"><div className="text-sm font-semibold text-primary-navy">{item.label}</div><div className="text-xs text-text-secondary">{item.hint}</div></div><input type="checkbox" checked={enabled} disabled={!canEdit} onChange={() => update({ capabilities: { ...draft.capabilities, [item.key]: !enabled } })} aria-label={`Khả năng ${item.label}`} className="mt-0.5 h-4 w-4 shrink-0 accent-primary-blue" /></label>;
        })}</div>
        <div className="flex flex-col gap-3 border-t border-border-default pt-4 sm:flex-row sm:items-end">
          <label className="flex flex-1 flex-col gap-1 text-xs"><span className="font-semibold text-primary-navy">Lý do phê duyệt / điều chỉnh cấu hình *</span><input type="text" value={draft.reason} disabled={!canEdit} maxLength={300} onChange={e => update({ reason: e.target.value })} placeholder="Nhập lý do cập nhật cấu hình để lưu vào nhật ký kiểm toán..." className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm disabled:opacity-70" /></label>
          <button type="button" disabled={!canEdit} onClick={() => void save()} className="min-h-[40px] shrink-0 rounded-md bg-primary-navy px-4 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Đang lưu…" : "Lưu cấu hình bãi xe"}</button>
        </div>
      </>}
      {feedback && <div role="status"><AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner></div>}
    </>}
  </section>;
}
