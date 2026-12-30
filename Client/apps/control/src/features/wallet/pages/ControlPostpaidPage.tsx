"use client";

// SRS Traceability: S15 (Postpaid Wallet & Debt), FR-M6-13, FR-M6-14, BE-10, Policy D01 (Sandbox)
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Download, Lock, Search, ShieldAlert, Unlock, X } from "lucide-react";
import { AlertBanner, KpiCard, StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";
import type { PostpaidAccountItem } from "@/lib/mock-data";

type FilterStatus = "ALL" | "ACTIVE" | "OVERDUE" | "LOCKED" | "DISABLED";

// Keep the legacy action status separate from the confirmed, loaded credit-enabled flag.
type DisplayPostpaidAccount = PostpaidAccountItem & { creditDisabled: boolean };

interface HistoryEntry {
  id: string;
  time: string;
  actor: string;
  detail: string;
}

export default function ControlPostpaidPage() {
  const {
    role,
    backendConnected,
    livePostpaid,
    refreshControlData,
    appendAuditLog,
    updatePostpaidLive,
    sendPostpaidReminderLive,
    fetchPostpaidHistoryLive,
  } = useControlRole();
  const [accounts, setAccounts] = useState<DisplayPostpaidAccount[]>([]);
  const [historyMap, setHistoryMap] = useState<Record<string, HistoryEntry[]>>({});
  const [query, setQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<FilterStatus>("ALL");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [customLimit, setCustomLimit] = useState<string>("500000");
  const [reason, setReason] = useState<string>("");
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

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
    if (!backendConnected || livePostpaid.length === 0) {
      setAccounts([]);
      setSelectedId(null);
      setHistoryMap({});
      setReason("");
      setFeedback(null);
      return;
    }
    const mapped: DisplayPostpaidAccount[] = livePostpaid.map((p) => ({
      smartId: p.smartId,
      customerName: p.customerName,
      tier: p.creditLimit >= 1000000 ? "Hạn mức từ 1 triệu" : "Hạn mức dưới 1 triệu",
      limit: p.creditLimit,
      currentDebt: p.creditUsed,
      overdueDays: p.overdueDays,
      creditDisabled: !p.creditEnabled || p.creditStatus === "INACTIVE",
      status:
        p.creditStatus === "SUSPENDED"
          ? "ACCOUNT_SUSPENDED"
          : p.creditStatus === "OVERDUE"
            ? "POSTPAID_LOCKED"
            : "ACTIVE",
    }));
    setAccounts(mapped);
    setSelectedId((prev) => (prev && mapped.some((m) => m.smartId === prev) ? prev : null));
  }, [backendConnected, livePostpaid]);

  function findLiveUserId(smartId: string): string | null {
    return livePostpaid.find((p) => p.smartId === smartId)?.userId ?? null;
  }

  useEffect(() => {
    if (!backendConnected || !selectedId) return;
    const uid = livePostpaid.find((p) => p.smartId === selectedId)?.userId;
    if (!uid) return;
    let active = true;
    void fetchPostpaidHistoryLive(uid).then((rows) => {
      if (!active) return;
      setHistoryMap((prev) => ({
        ...prev,
        [selectedId]: rows.map((r) => ({
          id: r.id,
          time: formatShortVnTime(r.timestamp),
          actor: r.actor,
          detail: r.amountVnd !== 0 ? `${r.detail} (${formatVnd(r.amountVnd)})` : r.detail,
        })),
      }));
    });
    return () => {
      active = false;
    };
  }, [backendConnected, selectedId, livePostpaid, fetchPostpaidHistoryLive]);

  const hasLoadedAccounts = backendConnected && livePostpaid.length > 0 && accounts.length > 0;
  const selectedAccount = hasLoadedAccounts ? accounts.find((a) => a.smartId === selectedId) ?? null : null;

  const totalDebt = accounts.reduce((acc, a) => acc + a.currentDebt, 0);
  const overdueAny = accounts.filter((a) => a.overdueDays > 7).length;
  const overdue30 = accounts.filter((a) => a.overdueDays > 30).length;

  const filteredAccounts = useMemo(() => {
    if (!hasLoadedAccounts) return [];
    const q = query.trim().toLowerCase();
    return accounts.filter((acc) => {
      const matchQuery =
        !q ||
        acc.customerName.toLowerCase().includes(q) ||
        acc.smartId.toLowerCase().includes(q) ||
        acc.tier.toLowerCase().includes(q);
      if (!matchQuery) return false;
      if (filterStatus === "ACTIVE") return !acc.creditDisabled && acc.status === "ACTIVE" && acc.overdueDays === 0;
      if (filterStatus === "DISABLED") return acc.creditDisabled;
      if (filterStatus === "OVERDUE") return acc.overdueDays > 0;
      if (filterStatus === "LOCKED") {
        return !acc.creditDisabled && (acc.status === "POSTPAID_LOCKED" || acc.status === "ACCOUNT_SUSPENDED");
      }
      return true;
    });
  }, [accounts, query, filterStatus, hasLoadedAccounts]);

  function pushHistory(smartId: string, detail: string) {
    const entry: HistoryEntry = {
      id: `H-${Date.now()}`,
      time: "Vừa xong",
      actor: role === "SYS_ADMIN" ? "Quản trị hệ thống" : role === "SYS_ACCOUNTANT" ? "Kế toán nền tảng" : "CSKH",
      detail,
    };
    setHistoryMap((prev) => ({
      ...prev,
      [smartId]: [entry, ...(prev[smartId] ?? [])],
    }));
  }

  function openDetail(acc: PostpaidAccountItem) {
    setSelectedId(acc.smartId);
    setCustomLimit(String(acc.limit));
    setReason("");
    requestAnimationFrame(() => document.getElementById("postpaid-detail")?.focus());
  }

  function adjustLimit(smartId: string, delta: number) {
    if (role !== "SYS_ADMIN") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được điều chỉnh hoặc khóa hạn mức.",
      });
      return;
    }
    const target = accounts.find((a) => a.smartId === smartId);
    if (!target || target.status !== "ACTIVE") {
      setFeedback({
        tone: "error",
        text: "Tài khoản đang ở trạng thái khóa; không thể thay đổi hạn mức.",
      });
      return;
    }
    const nextLimit = Math.max(0, target.limit + delta);
    setAccounts((prev) => prev.map((a) => (a.smartId === smartId ? { ...a, limit: nextLimit } : a)));
    if (selectedId === smartId) setCustomLimit(String(nextLimit));
    const liveUid = findLiveUserId(smartId);
    if (backendConnected && liveUid) {
      void updatePostpaidLive(liveUid, {
        creditLimit: nextLimit,
        reason: `Điều chỉnh nhanh hạn mức từ ${formatVnd(target.limit)} sang ${formatVnd(nextLimit)}`,
      });
    }
    appendAuditLog("Ví trả sau", `Cập nhật hạn mức trả sau thành ${formatVnd(nextLimit)}`, smartId);
    pushHistory(smartId, `Điều chỉnh nhanh hạn mức từ ${formatVnd(target.limit)} sang ${formatVnd(nextLimit)}`);
    setFeedback({
      tone: "success",
      text: `Đã cập nhật hạn mức ${smartId} thành ${formatVnd(nextLimit)}.`,
    });
  }

  function handleCustomLimitSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedAccount) return;
    if (role !== "SYS_ADMIN") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được thay đổi hạn mức ví trả sau.",
      });
      return;
    }
    const parsed = Number(customLimit);
    if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
      setFeedback({ tone: "error", text: "Hạn mức mới phải là số nguyên VND không âm." });
      return;
    }
    if (reason.trim().length < 5) {
      setFeedback({ tone: "error", text: "Vui lòng nhập lý do điều chỉnh (tối thiểu 5 ký tự) để ghi nhật ký kiểm toán." });
      return;
    }
    const oldLimit = selectedAccount.limit;
    setAccounts((prev) =>
      prev.map((a) => (a.smartId === selectedAccount.smartId ? { ...a, limit: parsed } : a))
    );
    const liveUid = findLiveUserId(selectedAccount.smartId);
    if (backendConnected && liveUid) {
      void updatePostpaidLive(liveUid, {
        creditLimit: parsed,
        reason: reason.trim(),
      });
    }
    appendAuditLog(
      "Ví trả sau",
      `Đổi hạn mức ${formatVnd(oldLimit)} → ${formatVnd(parsed)} (Lý do: ${reason.trim()})`,
      selectedAccount.smartId
    );
    pushHistory(
      selectedAccount.smartId,
      `Đổi hạn mức ${formatVnd(oldLimit)} → ${formatVnd(parsed)} — Lý do: ${reason.trim()}`
    );
    setReason("");
    setFeedback({
      tone: "success",
      text:
        parsed < selectedAccount.currentDebt
          ? `Đã giảm hạn mức ${selectedAccount.smartId} xuống ${formatVnd(parsed)}. Dư nợ hiện hữu ${formatVnd(selectedAccount.currentDebt)} vẫn được giữ nguyên để thu hồi.`
          : `Đã cập nhật hạn mức ${selectedAccount.smartId} thành ${formatVnd(parsed)} và lưu nhật ký kiểm toán.`,
    });
  }

  function lockPostpaid(smartId: string) {
    if (role !== "SYS_ADMIN") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được khóa ví trả sau.",
      });
      return;
    }
    setAccounts((prev) =>
      prev.map((a) => (a.smartId === smartId ? { ...a, status: "POSTPAID_LOCKED" } : a))
    );
    const liveUid = findLiveUserId(smartId);
    if (backendConnected && liveUid) {
      void updatePostpaidLive(liveUid, {
        creditStatus: "SUSPENDED",
        reason: "Khóa tính năng ví trả sau từ cổng Control",
      });
    }
    appendAuditLog("Ví trả sau", "Khóa tính năng ví trả sau", smartId);
    pushHistory(smartId, "Khóa tính năng rút tín dụng ví trả sau");
    setFeedback({ tone: "success", text: `Đã khóa tính năng ví trả sau cho ${smartId}.` });
  }

  function unlockPostpaid(smartId: string) {
    if (role !== "SYS_ADMIN") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được mở lại ví trả sau.",
      });
      return;
    }
    setAccounts((prev) =>
      prev.map((a) => (a.smartId === smartId ? { ...a, status: "ACTIVE" } : a))
    );
    const liveUid = findLiveUserId(smartId);
    if (backendConnected && liveUid) {
      void updatePostpaidLive(liveUid, {
        creditStatus: "ACTIVE",
        reason: "Khôi phục tính năng ví trả sau từ cổng Control",
      });
    }
    appendAuditLog("Ví trả sau", "Mở lại tính năng ví trả sau", smartId);
    pushHistory(smartId, "Mở lại tính năng ví trả sau");
    setFeedback({ tone: "success", text: `Đã khôi phục tính năng ví trả sau cho ${smartId}.` });
  }

  async function sendReminder(smartId: string) {
    if (role === "SYS_SUPPORT") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Vai trò CSKH không có quyền thao tác công nợ.",
      });
      return;
    }
    const liveUid = findLiveUserId(smartId);
    if (backendConnected && liveUid) {
      const res = await sendPostpaidReminderLive(liveUid);
      setFeedback({ tone: res.ok ? "success" : "error", text: res.message });
      return;
    }
    appendAuditLog("Ví trả sau", "Gửi nhắc nợ tự động", smartId);
    pushHistory(smartId, "Đã gửi thông báo nhắc thanh toán dư nợ qua ứng dụng và SMS");
    setFeedback({ tone: "success", text: `Đã gửi thông báo nhắc nợ tới ${smartId}.` });
  }

  function suspendOverdueAccount(smartId: string) {
    if (role !== "SYS_ADMIN") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được tạm khóa tài khoản quá hạn.",
      });
      return;
    }
    setAccounts((prev) =>
      prev.map((a) => (a.smartId === smartId ? { ...a, status: "ACCOUNT_SUSPENDED" } : a))
    );
    appendAuditLog("Ví trả sau", "Tạm khóa tài khoản nợ quá 30 ngày", smartId);
    pushHistory(smartId, "Tạm khóa toàn bộ tài khoản do nợ quá hạn vượt 30 ngày");
    setFeedback({
      tone: "success",
      text: `Đã tạm khóa tài khoản ${smartId} do dư nợ quá hạn trên 30 ngày.`,
    });
  }

  function exportCsv() {
    if (role === "SYS_SUPPORT") {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống hoặc Kế toán được xuất báo cáo công nợ.",
      });
      return;
    }
    appendAuditLog("Ví trả sau", `Xuất danh sách công nợ (${filteredAccounts.length} tài khoản)`, "CSV");
    setFeedback({
      tone: "success",
      text: `Đã khởi tạo tệp CSV công nợ ví trả sau (${filteredAccounts.length} tài khoản) và ghi nhận nhật ký.`,
    });
  }

  return (
    <ControlShell
      title="Quản lý Ví trả sau & Công nợ"
      subtitle="Theo dõi tổng dư nợ, điều chỉnh hạn mức và xử lý tài khoản quá hạn"
      actions={
        <button
          type="button"
          onClick={exportCsv}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-strong bg-surface px-4 text-sm font-semibold text-primary-navy hover:bg-surface-bg"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>Xuất CSV công nợ</span>
        </button>
      }
    >
      {feedback ? <AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner> : null}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Lọc trạng thái ví trả sau">
          {(
            [
              ["ALL", hasLoadedAccounts ? `Tất cả (${accounts.length})` : "Tất cả"],
              ["ACTIVE", "Trong hạn"],
              ["OVERDUE", "Quá hạn"],
              ["LOCKED", "Đã khóa"],
              ["DISABLED", "Chưa kích hoạt / đã tắt"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filterStatus === key}
              onClick={() => setFilterStatus(key)}
              className={`min-h-[44px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                filterStatus === key
                  ? "bg-primary-navy text-white"
                  : "border border-border-default bg-surface-bg text-text-secondary hover:text-text-main"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="relative flex min-w-0 w-full items-center sm:w-72">
          <span className="sr-only">Tìm khách hàng hoặc SmartID</span>
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-secondary" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm tên khách hàng, SmartID..."
            className="min-h-[44px] w-full rounded-lg border border-border-strong bg-surface-bg pl-9 pr-3 text-sm"
          />
        </label>
        <button type="button" onClick={() => void handleRefresh()} disabled={refreshing}
          className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy disabled:opacity-50">
          {refreshing ? "Đang tải lại…" : "Tải lại dữ liệu"}
        </button>
        {query ? <button type="button" onClick={() => setQuery("")} className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-xs font-semibold">Xóa tìm kiếm</button> : null}
        <p role="status" className="w-full text-xs text-text-secondary">Dữ liệu đã tải gần nhất, tối đa 50 tài khoản; chưa xác nhận cập nhật trực tiếp.
          {" "}{hasLoadedAccounts ? `Hiển thị ${filteredAccounts.length}/${accounts.length} tài khoản.` : "Chưa xác nhận danh sách công nợ."}</p>
        {refreshFailed ? <AlertBanner tone="warning">Không thể tải lại, hãy thử lại.</AlertBanner> : null}
      </section>

      <div className={`grid grid-cols-1 gap-6 ${selectedAccount ? "xl:grid-cols-3" : ""}`}>
        <section className={`min-w-0 overflow-x-auto rounded-xl border border-border-default bg-surface ${selectedAccount ? "xl:col-span-2" : ""}`}>
          {!hasLoadedAccounts ? (
            <div className="p-5 text-center text-sm text-text-secondary" role="status">
              <p className="font-semibold">Chưa xác nhận danh sách công nợ</p>
              <p>Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu.</p>
            </div>
          ) : filteredAccounts.length === 0 ? (
            <p className="p-5 text-center text-sm text-text-secondary" role="status">Không tìm thấy tài khoản ví trả sau phù hợp với bộ lọc hiện tại.</p>
          ) : (
          <table className="block w-full border-collapse text-left text-sm sm:table" role="table" aria-label="Danh sách công nợ">
            <thead className="hidden sm:table-header-group">
              <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                <th scope="col" className="px-4 py-3">Khách hàng / SmartID</th>
                <th scope="col" className="px-4 py-3 text-right">Hạn mức</th>
                <th scope="col" className="px-4 py-3 text-right">Dư nợ hiện tại</th>
                <th scope="col" className="px-4 py-3">Trạng thái</th>
                <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="block divide-y divide-border-default sm:table-row-group" role="rowgroup">
                {filteredAccounts.map((acc) => {
                  const exceedsLimit = acc.currentDebt > acc.limit;
                  const ratio = acc.limit > 0 ? Math.max(0, Math.min(100, Math.round((acc.currentDebt / acc.limit) * 100))) : null;
                  const isSelected = selectedId === acc.smartId;
                  return (
                    <tr
                      key={acc.smartId}
                      data-account-row
                      role="row"
                      className={`block p-2 sm:table-row sm:p-0 ${isSelected ? "bg-action-tint/40" : "hover:bg-surface-bg"}`}
                    >
                      <td role="cell" className="block px-3 py-2 sm:table-cell sm:px-4 sm:py-3">
                        <button
                          type="button"
                          onClick={() => openDetail(acc)}
                          className="min-h-[44px] text-left hover:underline"
                        >
                          <div className="font-semibold text-text-main">{acc.customerName}</div>
                          <div className="font-mono text-xs text-text-secondary">
                            {acc.smartId} • {acc.tier}
                            {acc.overdueDays > 0 ? ` • Quá hạn ${acc.overdueDays} ngày` : ""}
                          </div>
                        </button>
                      </td>
                      <td
                        role="cell"
                        className="block px-3 py-2 font-mono tabular-nums sm:table-cell sm:px-4 sm:py-3 sm:text-right"
                        data-testid={`limit-${acc.smartId}`}
                      >
                        <span className="mr-2 text-xs text-text-secondary sm:hidden">Hạn mức:</span>{formatVnd(acc.limit)}
                      </td>
                      <td role="cell" className="block px-3 py-2 sm:table-cell sm:px-4 sm:py-3 sm:text-right">
                        <span className="text-xs text-text-secondary sm:hidden">Dư nợ hiện tại:</span>
                        <div className="font-mono font-semibold tabular-nums">{formatVnd(acc.currentDebt)}</div>
                        {ratio === null ? (
                          <div className="mt-1 text-[11px] text-text-secondary">Tỷ lệ sử dụng: Không áp dụng</div>
                        ) : (
                        <div className="mt-1 h-1.5 w-24 sm:ml-auto overflow-hidden rounded-full bg-surface-subtle">
                          <div
                            className={`h-full rounded-full ${
                              exceedsLimit || acc.overdueDays > 30
                                ? "bg-error"
                                : acc.overdueDays > 0
                                  ? "bg-warning"
                                  : "bg-action-blue"
                            }`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>
                        )}
                        {exceedsLimit ? (
                          <div className="mt-0.5 text-[11px] font-medium text-error">Vượt hạn mức mới</div>
                        ) : null}
                      </td>
                      <td role="cell" className="block px-3 py-2 sm:table-cell sm:px-4 sm:py-3">
                        <StatusBadge
                          tone={
                            acc.creditDisabled
                              ? "neutral"
                              : acc.status === "ACCOUNT_SUSPENDED"
                                ? "error"
                              : acc.status === "POSTPAID_LOCKED"
                                ? "warning"
                                : acc.overdueDays > 30
                                  ? "error"
                                  : acc.overdueDays > 0
                                    ? "warning"
                                    : "success"
                          }
                        >
                          {acc.creditDisabled
                            ? "Chưa kích hoạt / đã tắt"
                            : acc.status === "ACCOUNT_SUSPENDED"
                              ? "Tạm khóa"
                            : acc.status === "POSTPAID_LOCKED"
                              ? "Đã khóa trả sau"
                              : acc.overdueDays > 30
                                ? "Quá hạn > 30 ngày"
                                : acc.overdueDays > 0
                                  ? `Quá hạn ${acc.overdueDays} ngày`
                                  : "Trong hạn"}
                        </StatusBadge>
                      </td>
                      <td role="cell" className="block px-3 py-2 sm:table-cell sm:px-4 sm:py-3 sm:text-right">
                        <div className="flex flex-wrap gap-2 sm:inline-flex sm:justify-end">
                          <button
                            type="button"
                            onClick={() => adjustLimit(acc.smartId, 100000)}
                            className="min-h-[40px] rounded-md bg-action-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-action-blue-hover"
                          >
                            +100k hạn mức
                          </button>
                          <button
                            type="button"
                            onClick={() => openDetail(acc)}
                            className="min-h-[40px] rounded-md border border-border-strong px-3 py-1.5 text-xs font-semibold text-primary-navy"
                          >
                            Chi tiết
                          </button>
                          <button
                            type="button"
                            onClick={() => lockPostpaid(acc.smartId)}
                            className="min-h-[40px] rounded-md border border-warning px-3 py-1.5 text-xs font-semibold text-warning-text"
                          >
                            Khóa trả sau
                          </button>
                          {acc.overdueDays > 0 ? (
                            <button
                              type="button"
                              onClick={() => sendReminder(acc.smartId)}
                              className="min-h-[40px] rounded-md border border-border-strong px-3 py-1.5 text-xs font-semibold text-text-main"
                            >
                              Nhắc nợ
                            </button>
                          ) : null}
                          {acc.overdueDays > 30 ? (
                            <button
                              type="button"
                              onClick={() => suspendOverdueAccount(acc.smartId)}
                              className="min-h-[40px] rounded-md bg-error px-3 py-1.5 text-xs font-semibold text-white"
                            >
                              Tạm khóa tài khoản
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          )}
        </section>

        {selectedAccount ? <aside
          id="postpaid-detail"
          tabIndex={-1}
          aria-label="Chi tiết điều chỉnh hạn mức và lịch sử công nợ"
          className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-5"
        >
          {selectedAccount ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-border-default pb-3">
                <div>
                  <h2 className="font-title text-base font-bold text-primary-navy">
                    {selectedAccount.customerName}
                  </h2>
                  <p className="font-mono text-xs text-text-secondary">
                    {selectedAccount.smartId} • {selectedAccount.tier}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  aria-label="Đóng khung chi tiết"
                  className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border border-border-default text-text-secondary hover:bg-surface-bg"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {!filteredAccounts.some((acc) => acc.smartId === selectedAccount.smartId) ? (
                <p role="status" className="rounded-lg bg-surface-subtle p-2 text-xs text-text-secondary">
                  Tài khoản đang xem không nằm trong bộ lọc hiện tại.
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface-bg p-3 text-xs">
                <div>
                  <div className="text-text-secondary">Hạn mức hiện tại</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-primary-navy">
                    {formatVnd(selectedAccount.limit)}
                  </div>
                </div>
                <div>
                  <div className="text-text-secondary">Dư nợ đang mở</div>
                  <div className="mt-0.5 font-mono text-sm font-bold text-error">
                    {formatVnd(selectedAccount.currentDebt)}
                  </div>
                </div>
              </div>

              <form onSubmit={handleCustomLimitSubmit} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-text-main">Điều chỉnh hạn mức mới (VND)</span>
                  <input
                    type="number"
                    min={0}
                    step={50000}
                    value={customLimit}
                    onChange={(e) => setCustomLimit(e.target.value)}
                    className="min-h-[42px] rounded-lg border border-border-strong px-3 font-mono text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs">
                  <span className="font-semibold text-text-main">Lý do điều chỉnh (bắt buộc ghi nhật ký)</span>
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Ví dụ: Điều chỉnh theo lịch sử thanh toán đúng hạn..."
                    className="rounded-lg border border-border-strong p-2.5 text-sm"
                  />
                </label>
                <p className="text-[11px] text-text-secondary">
                  Lưu ý nghiệp vụ: Giảm hạn mức xuống thấp hơn dư nợ hiện tại không xóa khoản nợ đã
                  phát sinh; hệ thống vẫn tiếp tục thu hồi theo thứ tự ưu tiên.
                </p>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-lg bg-action-blue px-4 text-sm font-semibold text-white hover:bg-action-blue-hover"
                >
                  Lưu hạn mức mới
                </button>
              </form>

              <div className="flex flex-wrap gap-2 border-t border-border-default pt-3">
                {selectedAccount.status === "ACTIVE" ? (
                  <button
                    type="button"
                    onClick={() => lockPostpaid(selectedAccount.smartId)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-warning px-3 text-xs font-semibold text-warning-text"
                  >
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Khóa tín dụng</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => unlockPostpaid(selectedAccount.smartId)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-success px-3 text-xs font-semibold text-white"
                  >
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Mở lại ví trả sau</span>
                  </button>
                )}
                {selectedAccount.overdueDays > 30 && selectedAccount.status !== "ACCOUNT_SUSPENDED" ? (
                  <button
                    type="button"
                    onClick={() => suspendOverdueAccount(selectedAccount.smartId)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-error px-3 text-xs font-semibold text-white"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tạm khóa</span>
                  </button>
                ) : null}
              </div>

              <div className="border-t border-border-default pt-3">
                <h3 className="text-xs font-bold uppercase tracking-wide text-text-secondary">
                  Lịch sử công nợ &amp; kiểm toán
                </h3>
                <ul className="mt-2 flex flex-col gap-2">
                  {(historyMap[selectedAccount.smartId] ?? []).map((h) => (
                    <li key={h.id} className="rounded-lg bg-surface-bg p-2.5 text-xs">
                      <div className="flex justify-between text-[11px] text-text-secondary">
                        <span className="font-semibold text-primary-navy">{h.actor}</span>
                        <span className="font-mono">{h.time}</span>
                      </div>
                      <p className="mt-0.5 text-text-main">{h.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          ) : (
            <div className="py-10 text-center text-sm text-text-secondary">
              Chọn một tài khoản trong bảng bên trái để xem chi tiết dư nợ, điều chỉnh hạn mức và
              lịch sử thu hồi.
            </div>
          )}
        </aside> : null}
      </div>
      <details className="rounded-xl border border-border-default bg-surface p-3">
        <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold text-primary-navy">Tổng quan công nợ trong danh sách đã tải</summary>
        <section aria-label="Tổng quan công nợ" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Dư nợ trong danh sách" value={hasLoadedAccounts ? formatVnd(totalDebt) : "Chưa xác nhận"} />
          <KpiCard label="Quá hạn (> 7 ngày)" value={hasLoadedAccounts ? String(overdueAny) : "Chưa xác nhận"} tone="warning" />
          <KpiCard label="Quá hạn (> 30 ngày)" value={hasLoadedAccounts ? String(overdue30) : "Chưa xác nhận"} tone="error" />
          <KpiCard label="Đối soát chủ bãi" value="Chưa xác nhận" hint="Không có số liệu đối soát tại danh sách này." />
        </section>
      </details>
      <details className="rounded-xl border border-border-default bg-surface p-3">
        <summary className="min-h-[44px] cursor-pointer py-3 text-sm font-semibold text-primary-navy">Tham khảo chính sách thử nghiệm</summary>
        <AlertBanner tone="warning" title="Chính sách mặc định môi trường thử nghiệm">
          Hạn mức chuẩn 500.000 ₫ • 7 ngày không lãi • Khóa tài khoản khi quá hạn trên 30 ngày. Chủ bãi luôn được đối soát doanh thu đầy đủ; nền tảng chịu rủi ro công nợ. Đây là thông tin thử nghiệm, không xác nhận cấu hình hoặc dữ liệu đối soát hiện tại.
        </AlertBanner>
      </details>
    </ControlShell>
  );
}
