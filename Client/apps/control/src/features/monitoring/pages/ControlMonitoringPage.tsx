"use client";

// SRS S12/S42: observed devices and open incident count from the existing monitoring API.
import { useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertBanner, KpiCard, StatusBadge, formatShortVnTime } from "@smartpark/ui";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";

const filters = [
  { value: "ALL", label: "Tất cả" },
  { value: "ACTIVE", label: "Đang hoạt động" },
  { value: "DEGRADED", label: "Suy giảm" },
  { value: "OFFLINE", label: "Ngoại tuyến" },
  { value: "MAINTENANCE", label: "Bảo trì" },
] as const;

type DeviceFilter = (typeof filters)[number]["value"];
const statusLabels = new Map<string, string>([["ACTIVE", "Đang hoạt động"], ["DEGRADED", "Suy giảm"], ["OFFLINE", "Ngoại tuyến"], ["MAINTENANCE", "Bảo trì"]]);
const normalized = (s: string) => s.toLocaleLowerCase("vi-VN").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
const unknown = "Chưa xác nhận";
const actionButton = "min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy hover:bg-surface-subtle disabled:opacity-50";

function telemetry(mode?: string) {
  if (mode === "LIVE_HEARTBEAT") return "Heartbeat thật";
  if (mode === "SANDBOX_SIMULATED") return "Mô phỏng";
  return "Chưa xác nhận nguồn đo";
}

export default function ControlMonitoringPage() {
  const params = useSearchParams();
  const lotValues = params.getAll("lotId");
  const attentionValues = params.getAll("attention");
  // Route changes reset the local text/status filter; a refresh of the same route does not.
  return <MonitoringWorkspace key={JSON.stringify([lotValues, attentionValues])} lotValues={lotValues} attentionValues={attentionValues} />;
}

function MonitoringWorkspace({lotValues, attentionValues}: {lotValues: string[]; attentionValues: string[]}) {
  const { role, backendConnected, liveLots, lotListStatus, liveMonitoring, monitoringState, monitoringScopeRevision, monitoringActionPending: busyId, refreshMonitoring, performDeviceActionLive } = useControlRole();
  const scope = JSON.stringify([role, monitoringScopeRevision]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const pending = useRef(false);
  const [notice, setNotice] = useState<{ scope: string; tone: "success" | "error"; text: string } | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DeviceFilter>("ALL");

  const canOperate = role === "SYS_ADMIN" || role === "SYS_SUPPORT";
  const ready = backendConnected && monitoringState === "ready" && liveMonitoring !== null;
  const monitoring = ready ? liveMonitoring : null;
  const devices = monitoring?.devices ?? [];
  const hasLotScope = lotValues.length > 0;
  const hasAttentionScope = attentionValues.length > 0;
  const validLotId = lotValues.length === 1 && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lotValues[0]!) ? lotValues[0]!.toLowerCase() : null;
  const validScope = (!hasLotScope || validLotId !== null) && (!hasAttentionScope || attentionValues.length === 1 && attentionValues[0] === "1");
  const confirmedLot = hasLotScope && validScope && backendConnected && lotListStatus === "ready"
    ? liveLots.find(lot => lot.id.toLowerCase() === validLotId) : undefined;
  const scopeAllowed = validScope && (!hasLotScope || confirmedLot !== undefined);
  const scopedDevices = scopeAllowed ? devices.filter(d => (!hasLotScope || d.lotId.toLowerCase() === validLotId)
    && (!hasAttentionScope || d.status !== "ACTIVE")) : [];
  const search = normalized(query.trim());
  const visible = scopedDevices.filter(d => (filter === "ALL" || d.status === filter) &&
    (!search || normalized([d.name,d.lotName,d.gateCode,d.connectionType].join(" ")).includes(search)));
  const loading = monitoringState === "loading" || monitoringState === "idle";
  const liveOnly = devices.some(d => d.telemetryMode === "LIVE_HEARTBEAT" && d.latencyMs != null && d.latencyMs > 0) &&
    devices.every(d => d.latencyMs == null || d.latencyMs <= 0 || d.telemetryMode === "LIVE_HEARTBEAT");

  async function runAction(deviceId: string, action: "PING" | "RESTART" | "SET_MAINTENANCE") {
    if (!ready || !canOperate || busyId !== null || pending.current || !visible.some(d => d.id === deviceId && statusLabels.has(d.status))) return;
    pending.current = true;
    setNotice(null);
    try {
      const res = await performDeviceActionLive(deviceId, action);
      if (scopeRef.current === scope) setNotice({ scope, tone: res.ok ? "success" : "error", text: res.message });
    } catch {
      if (scopeRef.current === scope) {
        setNotice({ scope, tone: "error", text: "Chưa xác nhận kết quả thao tác. Hãy làm mới trạng thái trước khi thử lại." });
        await refreshMonitoring();
      }
    } finally { pending.current = false; }
  }

  return (
    <ControlShell
      title="Giám sát Thiết bị, ALPR & Sức khỏe Hệ thống"
      subtitle="Tìm thiết bị cần xử lý theo bãi, trạng thái và nguồn tín hiệu đã xác nhận."
      actions={<button type="button" onClick={() => {setNotice(null);void refreshMonitoring();}} disabled={busyId !== null}
        className={actionButton+" px-4"}>Làm mới trạng thái</button>}
    >
      {loading ? <p role="status" className="rounded-xl border border-border-default bg-surface p-4 text-sm">Đang tải dữ liệu giám sát.</p> :
        !ready ? <p role="alert" className="rounded-xl border border-error bg-surface p-4 text-sm text-error">Không thể xác nhận dữ liệu giám sát. Hãy làm mới; không sử dụng số liệu hoặc thiết bị cũ.</p> : null}

      <p className="text-sm text-text-secondary">Các chỉ số dưới đây là toàn mạng, không giới hạn theo bộ lọc bãi xe.</p>
      <section aria-label="Chỉ số giám sát" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard label="Độ trễ theo số liệu đo"
          value={monitoring?.avgLatencySec != null ? `${monitoring.avgLatencySec.toFixed(2).replace(".", ",")}s` : unknown}
          hint={monitoring?.avgLatencySec != null ? liveOnly ? "Heartbeat thật; ngưỡng SLA 3,0s" : "Dữ liệu tổng hợp có thể gồm mô phỏng; không xác nhận SLA thật" : "Chưa có số liệu đo được xác nhận"}
          tone={monitoring?.avgLatencySec != null && liveOnly ? monitoring.avgLatencySec <= 3 ? "success" : "warning" : "default"} />
        <KpiCard label="Thiết bị hoạt động / Tổng"
          value={monitoring ? `${monitoring.onlineDevices} / ${monitoring.totalDevices}` : unknown} tone={monitoring ? "blue" : "default"} />
        <KpiCard label="Thiết bị cần chú ý" value={monitoring ? String(monitoring.warningDevices) : unknown}
          tone={!monitoring ? "default" : monitoring.warningDevices > 0 ? "warning" : "success"} />
        <KpiCard label="Sự cố kỹ thuật đang mở" value={monitoring ? String(monitoring.openIncidents) : unknown}
          hint="Tổng toàn mạng; chưa có chi tiết từng sự cố."
          tone={!monitoring ? "default" : monitoring.openIncidents > 0 ? "warning" : "success"} />
      </section>

      {notice?.scope === scope ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}
      {busyId !== null ? <p role="status" className="text-sm text-text-secondary">Đang xác nhận một yêu cầu thiết bị; không gửi lặp lại.</p> : null}

      <section className="min-w-0 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-section-title">Thiết bị đã xác nhận</h2>
        {hasLotScope || hasAttentionScope ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-default bg-surface-subtle p-3">
            <p className="min-w-0 break-words text-sm font-semibold">
              {!validScope ? "Liên kết giám sát không hợp lệ." : hasLotScope ? confirmedLot ? `Bãi đang xem: ${confirmedLot.name}` : "Chưa xác nhận bãi xe được yêu cầu." : "Toàn mạng"}
              {validScope && hasAttentionScope ? " • Chỉ thiết bị cần chú ý" : ""}
            </p>
            <Link href="/monitoring" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-primary-navy underline">Bỏ bộ lọc từ liên kết</Link>
          </div>
        ) : null}
        {!scopeAllowed ? <p role="status" className="mt-2 text-sm text-text-secondary">Không hiển thị thiết bị ngoài phạm vi liên kết đã xác nhận. Kiểm tra hoặc bỏ bộ lọc từ liên kết.</p>
        : !ready ? <p className="mt-2 text-sm text-text-secondary">Chỉ hiển thị thiết bị và thao tác khi dữ liệu mới được xác nhận.</p> : <>
          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,220px)]">
            <label className="flex min-w-0 flex-col gap-1 text-sm font-semibold">Tìm thiết bị
              <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tên, bãi, cổng, kết nối..."
                className="min-h-[44px] w-full rounded-md border border-border-strong bg-surface px-3 font-normal" />
            </label>
            <label className="flex flex-col gap-1 text-sm font-semibold">Lọc trạng thái
              <select value={filter} onChange={e => setFilter(e.target.value as DeviceFilter)}
                className="min-h-[44px] w-full rounded-md border border-border-strong bg-surface px-3 font-normal">
                {filters.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </label>
          </div>
          <p role="status" className="mt-3 text-sm text-text-secondary">Hiển thị {visible.length} / {scopedDevices.length} thiết bị đã tải.</p>
          {!canOperate ? <p className="mt-2 text-sm text-text-secondary">Bạn có quyền xem; thao tác kỹ thuật dành cho quản trị và hỗ trợ.</p> : null}
          {scopedDevices.length === 0 ? <p role="status" className="mt-3 text-sm">{hasLotScope || hasAttentionScope ? "Không có thiết bị trong phạm vi liên kết đã xác nhận." : "Chưa có thiết bị trong dữ liệu đã xác nhận."}</p>
            : visible.length === 0 ? <p role="status" className="mt-3 text-sm">Không có thiết bị phù hợp bộ lọc.</p>
            : <ul className="mt-4 grid min-w-0 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
              {visible.map(d => <li key={d.id} className="min-w-0 rounded-lg border border-border-default p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0"><h3 className="break-words font-semibold text-primary-navy">{d.name}</h3><p className="break-words text-xs text-text-secondary">{d.connectionType}</p></div>
                  <StatusBadge tone={d.status === "ACTIVE" ? "success" : d.status === "DEGRADED" ? "warning" : d.status === "OFFLINE" ? "error" : "neutral"}>{statusLabels.get(d.status) ?? "Chưa xác định"}</StatusBadge>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div className="min-w-0"><dt className="text-xs text-text-secondary">Bãi / Cổng</dt><dd className="break-words font-medium">{d.lotName} · {d.gateCode}</dd></div>
                  <div><dt className="text-xs text-text-secondary">Độ trễ</dt><dd>{d.latencyMs != null && d.latencyMs > 0 ? `${(d.latencyMs / 1000).toFixed(2).replace(".", ",")}s` : "Chưa đo"}</dd></div>
                  <div><dt className="text-xs text-text-secondary">Nguồn dữ liệu</dt><dd>{telemetry(d.telemetryMode)}</dd></div>
                  <div className="min-w-0"><dt className="text-xs text-text-secondary">Heartbeat gần nhất</dt><dd className="break-words">{d.lastHeartbeatAt ? formatShortVnTime(d.lastHeartbeatAt) : "Chưa có heartbeat"}</dd></div>
                </dl>
                {d.pendingCommand ? <p className="mt-2 break-words text-xs font-semibold text-action-blue">Chờ phản hồi: {d.pendingCommand}</p> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  {d.status === "ACTIVE" ? <button type="button" aria-label={`Ping kiểm tra ${d.name}`} disabled={!canOperate || busyId !== null || !statusLabels.has(d.status) || d.pendingCommand === "PING_REQUESTED"} onClick={() => void runAction(d.id,"PING")} className={actionButton}>Ping kiểm tra</button>
                    : <button type="button" aria-label={`Khởi động lại ${d.name}`} disabled={!canOperate || busyId !== null || !statusLabels.has(d.status) || d.pendingCommand === "RESTART_REQUESTED"} onClick={() => void runAction(d.id,"RESTART")} className={actionButton}>Khởi động lại</button>}
                  {d.status !== "MAINTENANCE" ? <button type="button" aria-label={`Bảo trì ${d.name}`} disabled={!canOperate || busyId !== null || !statusLabels.has(d.status)} onClick={() => void runAction(d.id,"SET_MAINTENANCE")} className={actionButton}>Bảo trì</button> : null}
                </div>
              </li>)}
            </ul>}
        </>}
      </section>
    </ControlShell>
  );
}
