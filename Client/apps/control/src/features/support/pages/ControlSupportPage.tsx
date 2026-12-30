"use client";

// SRS Traceability: S11 (High-level Disputes), S38 (Customer Support Queue)
import { useMemo, useState, type FormEvent } from "react";
import { Search } from "lucide-react";
import { AlertBanner, KpiCard, StatusBadge, formatShortVnTime } from "@smartpark/ui";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";

const normalizeSearch = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
const UNKNOWN = "Chưa xác nhận";

export default function ControlSupportPage() {
  const { role, backendConnected, liveDisputes, liveLots, refreshControlData, createDisputeLive, updateDisputeLive } = useControlRole();
  const [statusFilter, setStatusFilter] = useState<"ALL" | "OPEN" | "IN_PROGRESS" | "RESOLVED">("ALL");
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [smartId, setSmartId] = useState("");
  const [lotId, setLotId] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const canHandle = role === "SYS_ADMIN" || role === "SYS_SUPPORT";

  // The provider cannot distinguish an empty response from a failed slice load.
  const hasLoadedDisputes = backendConnected && liveDisputes.length > 0;
  const filtered = useMemo(() => {
    if (!hasLoadedDisputes) return [];
    const q = normalizeSearch(query.trim());
    return liveDisputes.filter((d) => {
      const matchesQuery = !q || [d.code, d.subject, d.customerName, d.smartId, d.lotName].some((field) =>
        normalizeSearch(field ?? "").includes(q)
      );
      if (!matchesQuery) return false;
      if (statusFilter === "ALL") return true;
      if (statusFilter === "RESOLVED") return d.status === "RESOLVED" || d.status === "CLOSED";
      return d.status === statusFilter;
    });
  }, [hasLoadedDisputes, liveDisputes, query, statusFilter]);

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

  async function handleCreateDispute(e: FormEvent) {
    e.preventDefault();
    if (!canHandle) {
      setNotice({ tone: "error", text: "Chỉ Quản trị hệ thống hoặc CSKH mới được tạo phiếu tranh chấp." });
      return;
    }
    const res = await createDisputeLive({
      smartId: smartId.trim(),
      lotId: lotId || null,
      subject: subject.trim(),
      message: message.trim(),
    });
    if (res.ok) {
      setSubject("");
      setMessage("");
    }
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleUpdateStatus(ticketId: string, nextStatus: "IN_PROGRESS" | "RESOLVED" | "CLOSED") {
    if (!canHandle) {
      setNotice({ tone: "error", text: "Kế toán nền tảng không có quyền xử lý tranh chấp CSKH." });
      return;
    }
    const note =
      resolutionNotes[ticketId]?.trim() ||
      (nextStatus === "RESOLVED"
        ? "Đã đối soát ảnh cổng và hoàn tất xử lý tranh chấp cho khách hàng."
        : "Đã tiếp nhận và đang phối hợp bãi xe xác minh bằng chứng.");
    const res = await updateDisputeLive(ticketId, { status: nextStatus, resolutionNote: note });
    if (res.ok) {
      setResolutionNotes((prev) => ({ ...prev, [ticketId]: "" }));
    }
    setNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  const openCount = liveDisputes.filter((d) => d.status === "OPEN").length;
  const inProgressCount = liveDisputes.filter((d) => d.status === "IN_PROGRESS").length;
  const resolvedCount = liveDisputes.filter((d) => d.status === "RESOLVED" || d.status === "CLOSED").length;

  return (
    <ControlShell
      title="Chăm sóc khách hàng & Xử lý Tranh chấp"
      subtitle="Tiếp nhận khiếu nại phiên gửi xe, lưu lịch sử trao đổi và phối hợp đối soát với bãi xe"
    >
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}
      <section className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-border-default bg-surface p-3">
        <label className="relative flex min-w-0 w-full items-center sm:w-80">
          <span className="sr-only">Tìm phiếu CSKH</span>
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-secondary" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Mã phiếu, khách, SmartID, tiêu đề, bãi..."
            className="min-h-[44px] w-full min-w-0 rounded-lg border border-border-strong bg-surface-bg pl-9 pr-3 text-sm"
          />
        </label>
        <button type="button" onClick={() => void handleRefresh()} disabled={refreshing}
          className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy disabled:opacity-50">
          {refreshing ? "Đang tải lại…" : "Tải lại dữ liệu"}
        </button>
        {query ? <button type="button" onClick={() => setQuery("")}
          className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold">Xóa tìm kiếm</button> : null}
        <div className="flex w-full flex-wrap gap-1" role="group" aria-label="Lọc trạng thái phiếu">
          {(
            [
              ["ALL", hasLoadedDisputes ? `Tất cả (${liveDisputes.length})` : "Tất cả"],
              ["OPEN", hasLoadedDisputes ? `Đang mở (${openCount})` : "Đang mở"],
              ["IN_PROGRESS", hasLoadedDisputes ? `Đang xử lý (${inProgressCount})` : "Đang xử lý"],
              ["RESOLVED", hasLoadedDisputes ? `Đã giải quyết (${resolvedCount})` : "Đã giải quyết"],
            ] as const
          ).map(([val, label]) => (
            <button key={val} type="button" aria-pressed={statusFilter === val} onClick={() => setStatusFilter(val)}
              className={`min-h-[44px] rounded-lg border border-border-default px-3 text-xs font-semibold ${statusFilter === val ? "bg-primary-navy text-white" : "bg-surface-bg text-text-secondary hover:text-text-main"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="w-full text-xs text-text-secondary" role="status">
          Dữ liệu tải gần nhất (API tối đa 50 phiếu), chưa xác nhận cập nhật trực tiếp.
          {" "}{hasLoadedDisputes ? `Hiển thị ${filtered.length}/${liveDisputes.length} phiếu đã tải.` : "Chưa xác nhận danh sách."}
        </p>
        {refreshFailed ? <AlertBanner tone="warning">Không thể tải lại dữ liệu. Hãy thử lại.</AlertBanner> : null}
      </section>

      <details className="rounded-xl border border-border-default bg-surface px-3 py-1">
        <summary className="min-h-[44px] cursor-pointer py-3 font-title text-sm font-semibold text-primary-navy">
          Tiếp nhận phiếu khiếu nại / tranh chấp mới
        </summary>
        <form onSubmit={handleCreateDispute} className="grid min-w-0 grid-cols-1 gap-3 pb-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">SmartID khách hàng</span>
            <input
              type="text"
              required
              value={smartId}
              onChange={(e) => setSmartId(e.target.value)}
              placeholder="SP-DRV-0001"
              className="min-h-[44px] rounded-md border border-border-strong px-3 font-mono text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Bãi xe liên quan</span>
            <select
              value={lotId}
              onChange={(e) => setLotId(e.target.value)}
              className="min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-sm"
            >
              <option value="">Toàn nền tảng</option>
              {liveLots.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs lg:col-span-2">
            <span className="font-semibold">Tiêu đề khiếu nại *</span>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="VD: Yêu cầu đối soát phí gửi xe làn ra cổng 01"
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs lg:col-span-3">
            <span className="font-semibold">Nội dung chi tiết</span>
            <input
              type="text"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Mô tả sự cố, thời gian ra/vào, mã giao dịch..."
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={!canHandle}
              className="min-h-[44px] w-full rounded-md bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
            >
              Tạo phiếu CSKH
            </button>
          </div>
        </form>
      </details>

      <div className="flex min-w-0 flex-col gap-3" aria-label="Danh sách phiếu CSKH">
        {!hasLoadedDisputes ? (
          <div role="status" className="rounded-xl border border-border-default bg-surface p-4 text-sm text-text-secondary">
            <p className="font-semibold">Chưa xác nhận danh sách phiếu</p>
            <p>Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu.</p>
          </div>
        ) : filtered.length === 0 ? (
          <p role="status" className="rounded-xl border border-border-default bg-surface p-4 text-sm text-text-secondary">
            Không tìm thấy phiếu phù hợp với bộ lọc hiện tại.
          </p>
        ) : filtered.map((t) => {
          const isClosed = t.status === "CLOSED";
          const isResolved = t.status === "RESOLVED";
          return (
            <section key={t.id} data-support-ticket className="min-w-0 rounded-xl border border-border-default bg-surface p-3 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all font-mono text-xs font-bold text-primary-navy">#{t.code}</span>
                    <h3 className="min-w-0 break-words font-title text-base font-semibold text-text-main">{t.subject}</h3>
                    <StatusBadge
                      tone={isClosed || isResolved ? "success" : t.status === "IN_PROGRESS" ? "info" : "warning"}
                    >
                      {isClosed
                        ? "Đã đóng vĩnh viễn"
                        : isResolved
                          ? "Đã giải quyết (chờ đóng)"
                          : t.status === "IN_PROGRESS"
                            ? "Đang xác minh"
                            : "Đang mở"}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 break-words text-xs text-text-secondary">
                    Khách hàng: <strong>{t.customerName}</strong> ({t.smartId}) • Bãi: <strong>{t.lotName}</strong> •
                    Tạo lúc {formatShortVnTime(t.createdAt)} • {t.messageCount} phản hồi
                  </p>
                  {t.latestMessage ? (
                    <p className="mt-2 break-words rounded-lg bg-surface-bg p-3 text-sm text-text-main">{t.latestMessage}</p>
                  ) : null}
                </div>
              </div>

              {!isClosed ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-default pt-3">
                  <input
                    type="text"
                    disabled={!canHandle}
                    value={resolutionNotes[t.id] ?? ""}
                    onChange={(e) => setResolutionNotes((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    aria-label={`Kết luận / lý do đóng phiếu ${t.code}`}
                    placeholder="Nhập kết luận xác minh / lý do đóng phiếu (tối thiểu 5 ký tự)..."
                    className="min-h-[44px] min-w-0 w-full rounded-md border border-border-strong px-3 text-xs sm:w-auto sm:flex-1"
                  />
                  {t.status === "OPEN" ? (
                    <button
                      type="button"
                      disabled={!canHandle}
                      onClick={() => handleUpdateStatus(t.id, "IN_PROGRESS")}
                      className="min-h-[44px] rounded-md border border-action-blue px-3 text-xs font-semibold text-action-blue disabled:opacity-50"
                    >
                      Nhận xác minh
                    </button>
                  ) : null}
                  {!isResolved ? (
                    <button
                      type="button"
                      disabled={!canHandle}
                      onClick={() => handleUpdateStatus(t.id, "RESOLVED")}
                      className="min-h-[44px] rounded-md bg-action-blue px-4 text-xs font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
                    >
                      Xác nhận giải quyết
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canHandle}
                      onClick={() => handleUpdateStatus(t.id, "CLOSED")}
                      className="min-h-[44px] rounded-md bg-primary-navy px-4 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      Đóng phiếu vĩnh viễn
                    </button>
                  )}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>
      <details className="rounded-xl border border-border-default bg-surface p-3">
        <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold text-primary-navy">Tổng quan phiếu trong danh sách đã tải</summary>
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <KpiCard label="Phiếu mới đang mở" value={hasLoadedDisputes ? String(openCount) : UNKNOWN} tone={hasLoadedDisputes && openCount > 0 ? "warning" : "default"} />
        <KpiCard label="Đang xác minh" value={hasLoadedDisputes ? String(inProgressCount) : UNKNOWN} tone="blue" />
        <KpiCard label="Đã giải quyết" value={hasLoadedDisputes ? String(resolvedCount) : UNKNOWN} tone={hasLoadedDisputes ? "success" : "default"} />
      </section>

      </details>
    </ControlShell>
  );
}
