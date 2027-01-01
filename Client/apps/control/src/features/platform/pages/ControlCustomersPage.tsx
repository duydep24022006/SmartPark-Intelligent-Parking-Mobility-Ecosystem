"use client";

// SRS Traceability: S04 (Customer Directory), S10 (Vehicle KYC Approval)
import { useDeferredValue, useMemo, useState } from "react";
import { AlertBanner, KpiCard, StatusBadge, formatVnd, type LiveCustomerSummary } from "@smartpark/ui";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";

const UNKNOWN = "Chưa xác nhận";
const SEARCH_NORMALIZE = (value: string) => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
const normalizePlateSearch = (value: string) => SEARCH_NORMALIZE(value).replace(/[^a-z0-9]/g, "");

interface KycVehicleItem {
  id: string;
  smartId: string;
  owner: string;
  plate: string;
  vehicleType: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
}

export default function ControlCustomersPage() {
  const {
    role,
    backendConnected,
    liveCustomers,
    liveKycVehicles,
    refreshControlData,
    reviewKycVehicleLive,
    updateCustomerStatusLive,
  } = useControlRole();

  const [tab, setTab] = useState<"customers" | "kyc">("customers");
  const [search, setSearch] = useState("");
  const [kycFilter, setKycFilter] = useState<"ALL" | "PENDING" | "APPROVED" | "REJECTED">("ALL");
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const customers = useMemo(() => backendConnected ? liveCustomers : [], [backendConnected, liveCustomers]);
  const items = useMemo<KycVehicleItem[]>(() => backendConnected
    ? liveKycVehicles.map((v) => ({
        id: v.vehicleId,
        smartId: v.smartId,
        owner: v.ownerName,
        plate: v.plate,
        vehicleType: v.vehicleType === "CAR" ? "Ô tô"
          : v.vehicleType === "EBIKE" ? "Xe điện"
          : v.vehicleType === "BICYCLE" ? "Xe đạp"
          : v.vehicleType === "TRUCK" ? "Xe tải"
          : v.vehicleType === "MOTORBIKE" ? "Xe máy" : v.vehicleType,
        status: v.status,
      }))
    : [], [backendConnected, liveKycVehicles]);

  const canManage = backendConnected && (role === "SYS_ADMIN" || role === "SYS_SUPPORT");
  const deferredSearch = useDeferredValue(search);
  const q = SEARCH_NORMALIZE(deferredSearch.trim());
  const plateQuery = normalizePlateSearch(deferredSearch);

  const filteredCustomers = useMemo(
    () => customers.filter((c) =>
      !q || [c.fullName, c.smartId, c.email, c.phone].some((value) => SEARCH_NORMALIZE(value ?? "").includes(q))),
    [customers, q]
  );

  const filteredKyc = useMemo(
    () => items.filter((item) =>
      (kycFilter === "ALL" || item.status === kycFilter) &&
      (!q || (/[\p{L}\p{N}]/u.test(q) && ([item.plate, item.owner, item.smartId].some((value) => SEARCH_NORMALIZE(value ?? "").includes(q)) ||
        (plateQuery && normalizePlateSearch(item.plate).includes(plateQuery)))))),
    [items, kycFilter, q, plateQuery]
  );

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

  async function decideKyc(id: string, next: "APPROVED" | "REJECTED") {
    if (!canManage) {
      setMsg({ tone: "error", text: "Không có quyền thực hiện: Kế toán nền tảng không được duyệt hồ sơ phương tiện." });
      return;
    }
    const res = await reviewKycVehicleLive(id, next);
    setMsg({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function toggleCustomerStatus(userId: string, currentStatus: string) {
    if (!canManage) {
      setMsg({ tone: "error", text: "Chỉ Quản trị hệ thống hoặc CSKH mới được khóa/mở tài khoản khách hàng." });
      return;
    }
    const next = currentStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
    const res = await updateCustomerStatusLive(userId, next);
    setMsg({ tone: res.ok ? "success" : "error", text: res.message });
  }

  const pendingCount = items.filter((i) => i.status === "PENDING").length;
  const suspendedUsers = customers.filter((c) => c.status !== "ACTIVE").length;

  function customerStatus(c: LiveCustomerSummary) {
    return <StatusBadge tone={c.status === "ACTIVE" ? "success" : "error"}>{c.status === "ACTIVE" ? "Đang hoạt động" : "Tạm khóa"}</StatusBadge>;
  }
  function customerAction(c: LiveCustomerSummary) {
    return (
      <button type="button" disabled={!canManage} onClick={() => toggleCustomerStatus(c.userId, c.status)}
        className={`min-h-[44px] rounded-md px-3 text-xs font-semibold disabled:opacity-50 ${c.status === "ACTIVE" ? "border border-error text-error hover:bg-error-bg" : "bg-success text-white"}`}>
        {c.status === "ACTIVE" ? "Tạm khóa" : "Mở khóa"}
      </button>
    );
  }
  function kycStatus(item: KycVehicleItem) {
    return <StatusBadge tone={item.status === "APPROVED" ? "success" : item.status === "REJECTED" ? "error" : "warning"}>{item.status === "APPROVED" ? "Đã duyệt" : item.status === "REJECTED" ? "Từ chối" : "Chờ duyệt"}</StatusBadge>;
  }
  function kycAction(item: KycVehicleItem) {
    return item.status === "PENDING" ? (
      <div className="inline-flex flex-wrap gap-2">
        <button type="button" disabled={!canManage} onClick={() => decideKyc(item.id, "APPROVED")} className="min-h-[44px] rounded-md bg-action-blue px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Duyệt hồ sơ</button>
        <button type="button" disabled={!canManage} onClick={() => decideKyc(item.id, "REJECTED")} className="min-h-[44px] rounded-md border border-error px-3 py-1.5 text-xs font-semibold text-error disabled:opacity-50">Từ chối</button>
      </div>
    ) : <span className="text-xs text-text-secondary">Hoàn tất</span>;
  }

  return (
    <ControlShell
      title="Người dùng & Duyệt hồ sơ phương tiện"
      subtitle="Quản lý danh bạ khách hàng, trạng thái tài khoản và phê duyệt giấy đăng ký xe tập trung"
    >
      {msg ? <AlertBanner tone={msg.tone}>{msg.text}</AlertBanner> : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Danh mục người dùng" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={tab === "customers"} onClick={() => setTab("customers")}
            className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${tab === "customers" ? "bg-primary-navy text-white" : "border-border-strong bg-surface text-primary-navy"}`}>
            Danh bạ người dùng{customers.length ? ` (${customers.length})` : ""}
          </button>
          <button type="button" aria-pressed={tab === "kyc"} onClick={() => setTab("kyc")}
            className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${tab === "kyc" ? "bg-primary-navy text-white" : "border-border-strong bg-surface text-primary-navy"}`}>
            Duyệt KYC phương tiện{items.length ? ` (${pendingCount} chờ)` : ""}
          </button>
        </div>
        <button type="button" disabled={refreshing} onClick={() => void handleRefresh()}
          className="min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy disabled:opacity-50">
          {refreshing ? "Đang tải lại…" : "Tải lại dữ liệu"}
        </button>
      </div>
      {refreshFailed ? <AlertBanner tone="warning">Không thể tải lại dữ liệu. Hãy thử lại.</AlertBanner> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label={tab === "customers" ? "Tìm người dùng theo SmartID, tên, email hoặc số điện thoại" : "Tìm hồ sơ theo biển số, tên chủ xe hoặc SmartID"}
          placeholder={tab === "customers" ? "SmartID, tên, email, số điện thoại..." : "Biển số, tên chủ xe, SmartID..."}
          className="min-h-[44px] w-full sm:w-80 min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm"
        />
        {search ? <button type="button" onClick={() => setSearch("")} className="min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy">Xóa tìm kiếm</button> : null}
        {tab === "kyc" ? (
          <select aria-label="Lọc trạng thái KYC" value={kycFilter}
            onChange={(e) => setKycFilter(e.target.value as typeof kycFilter)}
            className="min-h-[44px] w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold sm:w-auto">
            <option value="ALL">Tất cả trạng thái</option>
            <option value="PENDING">Chờ duyệt</option>
            <option value="APPROVED">Đã duyệt</option>
            <option value="REJECTED">Từ chối</option>
          </select>
        ) : null}
      </div>
      <p className="text-xs text-text-secondary" role="status">Dữ liệu đã tải gần nhất (tối đa 50 mỗi danh sách), chưa xác nhận cập nhật trực tiếp.
        {" "}{tab === "customers"
          ? customers.length ? `Hiển thị ${filteredCustomers.length}/${customers.length} người dùng.` : "Chưa xác nhận danh sách người dùng."
          : items.length ? `Hiển thị ${filteredKyc.length}/${items.length} hồ sơ.` : "Chưa xác nhận danh sách hồ sơ phương tiện."}
      </p>

      {tab === "customers" ? (
        <section className="min-w-0 overflow-x-auto rounded-xl border border-border-default bg-surface">
          {filteredCustomers.length === 0 ? (
            <p role="status" className="p-5 text-center text-sm text-text-secondary">
              <span className="block font-semibold">{customers.length ? "Không có người dùng phù hợp bộ lọc" : "Chưa xác nhận danh sách người dùng"}</span>
              {!customers.length ? <span className="block mt-1">Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu.</span> : null}
            </p>
          ) : <>
          <ul className="divide-y divide-border-default sm:hidden">
            {filteredCustomers.map((c) => (
              <li key={c.userId} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><p className="break-words font-semibold">{c.fullName}</p><p className="font-mono text-xs text-text-secondary">{c.smartId}</p></div>{customerStatus(c)}</div>
                <p className="break-words text-xs text-text-secondary">{c.email} • {c.phone}</p>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div><dt className="text-text-secondary">Số xe</dt><dd>{c.vehicleCount}</dd></div>
                  <div><dt className="text-text-secondary">Ví chính</dt><dd>{formatVnd(c.mainBalance)}</dd></div>
                  <div><dt className="text-text-secondary">Dư nợ trả sau</dt><dd>{formatVnd(c.creditUsed)}</dd></div>
                </dl>
                <div className="flex justify-end">{customerAction(c)}</div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full border-collapse text-left text-sm sm:table">
            <thead>
              <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                <th scope="col" className="px-4 py-3">Khách hàng / SmartID</th>
                <th scope="col" className="px-4 py-3">Liên hệ</th>
                <th scope="col" className="px-4 py-3 text-center">Số xe</th>
                <th scope="col" className="px-4 py-3 text-right">Ví chính</th>
                <th scope="col" className="px-4 py-3 text-right">Dư nợ trả sau</th>
                <th scope="col" className="px-4 py-3">Trạng thái</th>
                <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {filteredCustomers.map((c) => (
                <tr key={c.userId} className="hover:bg-surface-bg">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-text-main">{c.fullName}</div>
                    <div className="font-mono text-xs text-text-secondary">{c.smartId}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-text-secondary">
                    <div>{c.email}</div>
                    <div className="font-mono">{c.phone}</div>
                  </td>
                  <td className="px-4 py-3 text-center font-mono font-semibold">{c.vehicleCount}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{formatVnd(c.mainBalance)}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    <span className={c.creditUsed > 0 ? "font-semibold text-warning-text" : "text-text-secondary"}>
                      {formatVnd(c.creditUsed)}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {customerStatus(c)}
                  </td>
                  <td className="px-4 py-3 text-right">{customerAction(c)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>}
        </section>
      ) : (
        <section className="min-w-0 overflow-x-auto rounded-xl border border-border-default bg-surface">
          {filteredKyc.length === 0 ? (
            <p role="status" className="p-5 text-center text-sm text-text-secondary">
              <span className="block font-semibold">{items.length ? "Không có hồ sơ phương tiện phù hợp bộ lọc" : "Chưa xác nhận danh sách hồ sơ phương tiện"}</span>
              {!items.length ? <span className="block mt-1">Danh sách có thể trống hoặc chưa tải được. Hãy tải lại dữ liệu.</span> : null}
            </p>
          ) : <>
          <ul className="divide-y divide-border-default sm:hidden">
            {filteredKyc.map((item) => (
              <li key={item.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-mono font-semibold">{item.plate}</p><p className="text-xs text-text-secondary">{item.vehicleType}</p></div>{kycStatus(item)}</div>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div className="min-w-0"><dt className="text-text-secondary">Chủ xe</dt><dd className="break-words">{item.owner}</dd></div>
                  <div><dt className="text-text-secondary">SmartID / Mã hồ sơ</dt><dd className="break-words">{item.smartId} • {item.id.slice(0, 8).toUpperCase()}</dd></div>
                </dl>
                <div className="flex justify-end">{kycAction(item)}</div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full border-collapse text-left text-sm sm:table">
            <thead>
              <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
                <th scope="col" className="px-4 py-3">Mã hồ sơ / SmartID</th>
                <th scope="col" className="px-4 py-3">Chủ xe</th>
                <th scope="col" className="px-4 py-3">Biển số &amp; Loại xe</th>
                <th scope="col" className="px-4 py-3">Trạng thái</th>
                <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {filteredKyc.map((item) => (
                <tr key={item.id} className="hover:bg-surface-bg">
                  <td className="px-4 py-3 font-mono text-xs">
                    <div className="font-semibold text-primary-navy">{item.id.slice(0, 8).toUpperCase()}</div>
                    <div className="text-text-secondary">{item.smartId}</div>
                  </td>
                  <td className="px-4 py-3 font-medium">{item.owner}</td>
                  <td className="px-4 py-3">
                    <div className="font-mono font-semibold">{item.plate}</div>
                    <div className="text-xs text-text-secondary">{item.vehicleType}</div>
                  </td>
                  <td className="px-4 py-3">
                    {kycStatus(item)}
                  </td>
                  <td className="px-4 py-3 text-right">{kycAction(item)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>}
        </section>
      )}
      <details className="rounded-xl border border-border-default bg-surface p-3">
        <summary className="min-h-[44px] cursor-pointer py-3 font-semibold text-sm text-primary-navy">Thống kê trong danh sách đã tải</summary>
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <KpiCard label="Người dùng đã tải" value={customers.length ? String(customers.length) : UNKNOWN} />
          <KpiCard label="Tài khoản không hoạt động" value={customers.length ? String(suspendedUsers) : UNKNOWN} />
          <KpiCard label="Hồ sơ phương tiện đã tải" value={items.length ? String(items.length) : UNKNOWN} />
          <KpiCard label="Hồ sơ trong danh sách chờ duyệt" value={items.length ? String(pendingCount) : UNKNOWN} />
        </section>
      </details>
    </ControlShell>
  );
}
