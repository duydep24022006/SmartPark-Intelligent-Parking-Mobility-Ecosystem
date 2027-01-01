"use client";

// SRS Traceability: A03 (Employee Directory & Role), A33-A35 (Staff & Shifts)
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertBanner, StatusBadge } from "@smartpark/ui";
import { PartnerShell } from "@/components/PartnerShell";
import { PartnerListStateMessage, partnerListStatus } from "@/components/PartnerListStateMessage";
import { usePartner } from "@/providers/PartnerContext";

interface StaffItem {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
}

function staffRoleLabel(role: string) {
  if (role === "OWNER") return "Chủ bãi xe";
  if (role === "MANAGER") return "Quản lý bãi";
  if (role === "GUARD") return "Bảo vệ trực cổng";
  return "Chưa xác nhận vai trò";
}

function staffStatusLabel(status: string) {
  if (status === "ACTIVE") return "Đang trực";
  if (status === "SUSPENDED") return "Tạm khóa";
  if (status === "REVOKED") return "Đã thu hồi";
  return "Chưa xác nhận trạng thái";
}

function staffStatusActionAllowed(item: StaffItem) {
  return (item.role === "MANAGER" || item.role === "GUARD") &&
    (item.status === "ACTIVE" || item.status === "SUSPENDED");
}

export default function PartnerStaffPage() {
  const { currentUser, selectedLotId, role, gateWorkspaceRevision, offlineMode } = usePartner();
  const scopeKey = JSON.stringify([currentUser?.userId, selectedLotId, role, gateWorkspaceRevision, offlineMode]);
  return (
    <PartnerShell title="Nhân sự bãi xe & Ca trực">
      <StaffWorkspace key={scopeKey} />
    </PartnerShell>
  );
}

function StaffWorkspace() {
  const { role, currentUser, selectedLotId, backendConnected, offlineMode, liveStaff, createStaffLive, updateStaffStatusLive, loadState, reloadCurrentLot } = usePartner();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [staffRole, setStaffRole] = useState<"MANAGER" | "GUARD">("GUARD");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const pendingRef = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const visibleStaff = useMemo<StaffItem[]>(() => liveStaff.map(s => ({
    id: s.roleGrantId,
    name: s.fullName,
    email: s.email,
    phone: s.phone,
    role: s.role,
    status: s.status,
  })), [liveStaff]);
  const sourceStatus = partnerListStatus(backendConnected, loadState.lots, loadState.staff);
  const listStatus = sourceStatus === "ready" && visibleStaff.length === 0 ? "loading" : sourceStatus;
  const isOwner = role === "OWNER" && Boolean(currentUser?.grants.some(g => g.lotId === selectedLotId && g.role === "OWNER"));
  const canMutate = isOwner && backendConnected && !offlineMode && (listStatus === "ready" || listStatus === "empty");
  const creating = pending.has("create");

  function begin(key: string) {
    if (!canMutate || pendingRef.current.has(key)) return false;
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    setNotice(null);
    return true;
  }

  function finish(key: string) {
    pendingRef.current.delete(key);
    if (mounted.current) setPending(new Set(pendingRef.current));
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault();
    if (!canMutate) return;
    if (!fullName.trim() || !email.includes("@") || !phone.trim()) {
      setNotice({ tone: "error", text: "Vui lòng nhập đầy đủ họ tên, email và số điện thoại." });
      return;
    }
    if (!begin("create")) return;
    try {
      const res = await createStaffLive({
        fullName: fullName.trim(), email: email.trim(), phone: phone.trim(), role: staffRole,
      });
      if (!mounted.current) return;
      if (res.ok) { setFullName(""); setEmail(""); setPhone(""); }
      setNotice({ tone: res.ok ? "success" : "error", text: res.message });
    } catch {
      if (mounted.current) setNotice({ tone: "error", text: "Chưa xác nhận kết quả. Kiểm tra danh sách trước khi thử lại." });
    } finally { finish("create"); }
  }

  async function handleToggleStatus(item: StaffItem) {
    if (!staffStatusActionAllowed(item) || !begin(item.id)) return;
    try {
      const res = await updateStaffStatusLive(item.id, item.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE");
      if (mounted.current) setNotice({ tone: res.ok ? "success" : "error", text: res.message });
    } catch {
      if (mounted.current) setNotice({ tone: "error", text: "Chưa xác nhận kết quả. Kiểm tra danh sách trước khi thử lại." });
    } finally { finish(item.id); }
  }

  return (
    <>
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}
      {(!backendConnected || offlineMode) && (
        <p role="status" className="text-sm text-text-secondary">Chỉ xem. Không thể thay đổi nhân sự khi chưa kết nối.</p>
      )}

      <section className="rounded-lg border border-border-default bg-surface p-4">
        <h2 className="mb-3 font-title text-base font-semibold text-primary-navy">
          Thêm nhân sự vận hành bãi xe
        </h2>
        <form onSubmit={handleAddStaff} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Họ và tên</span>
            <input
              type="text"
              value={fullName}
              disabled={!canMutate || creating}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Văn B"
              className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Email công vụ</span>
            <input
              type="email"
              value={email}
              disabled={!canMutate || creating}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="guard2@smartpark.local"
              className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Số điện thoại</span>
            <input
              type="text"
              value={phone}
              disabled={!canMutate || creating}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0912345678"
              className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Vai trò</span>
            <select
              value={staffRole}
              disabled={!canMutate || creating}
              onChange={(e) => setStaffRole(e.target.value as "MANAGER" | "GUARD")}
              aria-label="Chọn vai trò nhân sự"
              className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm"
            >
              <option value="GUARD">Bảo vệ trực cổng</option>
              <option value="MANAGER">Quản lý bãi</option>
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={!canMutate || creating}
              className="min-h-[40px] w-full rounded-md bg-action-blue px-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? "Đang tạo..." : "Thêm nhân sự"}
            </button>
          </div>
        </form>
      </section>

      <section className="overflow-x-auto rounded-lg border border-border-default bg-surface">
        {listStatus !== "ready" && listStatus !== "empty" ? (
          <div className="p-4">
            <PartnerListStateMessage status={listStatus} label="danh sách nhân sự bãi xe" onRetry={reloadCurrentLot} />
          </div>
        ) : listStatus === "empty" ? (
          <p role="status" className="px-4 py-8 text-center text-sm text-text-secondary">
            Danh sách nhân sự của bãi đã tải và chưa có bản ghi.
          </p>
        ) : (
          <>
            <ul role="list" aria-label="Danh sách nhân sự bãi xe" className="divide-y divide-border-default md:hidden">
              {visibleStaff.map((m) => (
                <li key={m.id} className="min-w-0 p-4">
                  <h3 className="min-w-0 break-words text-sm font-semibold leading-5">{m.name}</h3>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-text-secondary">{staffRoleLabel(m.role)}</span>
                    <StatusBadge tone={m.status === "ACTIVE" ? "success" : "warning"}>
                      {staffStatusLabel(m.status)}
                    </StatusBadge>
                  </div>
                  <dl className="mt-3 grid min-w-0 gap-2 text-sm">
                    <div className="min-w-0">
                      <dt className="text-xs text-text-secondary">Email</dt>
                      <dd className="break-all">{m.email || "Chưa cung cấp"}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-text-secondary">Số điện thoại</dt>
                      <dd className="break-words">{m.phone || "Chưa cung cấp"}</dd>
                    </div>
                  </dl>
                  {m.role === "OWNER" ? (
                    <p className="mt-3 text-xs text-text-secondary">Chủ bãi chính</p>
                  ) : !staffStatusActionAllowed(m) ? (
                    <p className="mt-3 text-xs text-text-secondary">Không có thao tác xác nhận</p>
                  ) : (
                    <button
                      type="button"
                      disabled={!canMutate || pending.has(m.id)}
                      aria-busy={pending.has(m.id)}
                      onClick={() => handleToggleStatus(m)}
                      aria-label={`${m.status === "ACTIVE" ? "Tạm khóa" : "Mở lại"} nhân sự ${m.name}`}
                      className="mt-3 min-h-[44px] w-full rounded-md border border-border-strong px-3 text-sm font-semibold hover:bg-surface-subtle focus-visible:outline focus-visible:outline-2 focus-visible:outline-action-blue disabled:opacity-50"
                    >
                      {pending.has(m.id) ? "Đang cập nhật..." : m.status === "ACTIVE" ? "Tạm khóa" : "Mở lại"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <table className="hidden w-full border-collapse text-left text-sm md:table">
            <thead>
              <tr className="border-b border-border-default bg-surface-subtle text-label-md text-on-surface-subtle">
                <th scope="col" className="px-4 py-3">Họ và tên</th>
                <th scope="col" className="px-4 py-3">Vai trò</th>
                <th scope="col" className="px-4 py-3">Liên hệ</th>
                <th scope="col" className="px-4 py-3">Trạng thái</th>
                <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {visibleStaff.map((m) => (
                <tr key={m.id} className="hover:bg-surface-bg">
                  <td className="px-4 py-3 font-semibold">{m.name}</td>
                  <td className="px-4 py-3">{staffRoleLabel(m.role)}</td>
                  <td className="px-4 py-3 font-mono text-xs text-text-secondary">
                    <div>{m.email || "Chưa cung cấp"}</div>
                    <div>{m.phone || "Chưa cung cấp"}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={m.status === "ACTIVE" ? "success" : "warning"}>
                      {staffStatusLabel(m.status)}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {m.role === "OWNER" ? (
                      <span className="text-xs text-text-secondary">Chủ bãi chính</span>
                    ) : !staffStatusActionAllowed(m) ? (
                      <span className="text-xs text-text-secondary">Không có thao tác xác nhận</span>
                    ) : (
                      <button
                        type="button"
                        disabled={!canMutate || pending.has(m.id)}
                      aria-busy={pending.has(m.id)}
                        onClick={() => handleToggleStatus(m)}
                        className="min-h-[36px] rounded-md border border-border-strong px-2.5 text-xs font-semibold hover:bg-surface-subtle disabled:opacity-50"
                      >
                        {pending.has(m.id) ? "Đang cập nhật..." : m.status === "ACTIVE" ? "Tạm khóa" : "Mở lại"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
      </section>
    </>
  );
}
