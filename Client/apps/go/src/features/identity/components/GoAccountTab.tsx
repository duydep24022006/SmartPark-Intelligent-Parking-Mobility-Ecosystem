"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Lock, ShieldAlert, Trash2, Unlock } from "lucide-react";
import { StatusBadge, formatVnd } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";
import { GoEmailVerificationCard } from "./GoEmailVerificationCard";

export function GoAccountTab({
  onNotice,
}: {
  onNotice: (notice: { tone: "success" | "error"; text: string }) => void;
}) {
  const {
    backendConnected,
    userSmartId,
    userFullName,
    userEmail,
    userPhone,
    creditSummary,
    reservations,
    vehicles,
    addVehicleLive,
    toggleTheftLockLive,
    removeVehicleLive,
    updateProfileNameLive,
    changePasswordLive,
  } = useGo();

  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState("MOTORBIKE");
  const [editName, setEditName] = useState(userFullName);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (userFullName && userFullName !== "Đang tải...") {
      setEditName(userFullName);
    }
  }, [userFullName]);

  async function handleAddVehicle(e: FormEvent) {
    e.preventDefault();
    if (!plate.trim()) {
      onNotice({ tone: "error", text: "Vui lòng nhập biển số phương tiện." });
      return;
    }
    const res = await addVehicleLive(plate.trim(), vehicleType);
    if (!res.ok) {
      onNotice({ tone: "error", text: res.message });
      return;
    }
    setPlate("");
    onNotice({ tone: "success", text: res.message });
  }

  async function handleToggleLock(id: string, nextLock: boolean) {
    const res = await toggleTheftLockLive(id, nextLock);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleRemove(id: string) {
    const res = await removeVehicleLive(id);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleSaveName(e: FormEvent) {
    e.preventDefault();
    if (!editName.trim() || editName.trim().length < 2) {
      onNotice({ tone: "error", text: "Họ tên phải có tối thiểu 2 ký tự." });
      return;
    }
    setBusy(true);
    const res = await updateProfileNameLive(editName.trim());
    setBusy(false);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    if (!currentPassword || newPassword.length < 8) {
      onNotice({ tone: "error", text: "Vui lòng nhập mật khẩu hiện tại và mật khẩu mới từ 8 ký tự." });
      return;
    }
    setBusy(true);
    const res = await changePasswordLive(currentPassword, newPassword);
    setBusy(false);
    if (res.ok) {
      setCurrentPassword("");
      setNewPassword("");
    }
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  // Identity indicates a previously received dashboard snapshot, not live freshness.
  const hasDashboard = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  const activeReservationsCount = reservations.filter(
    (r) => r.status === "CONFIRMED" || r.status === "PENDING"
  ).length;

  return (
    <>
      <GoEmailVerificationCard />
      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Phương tiện đã đăng ký{hasDashboard ? ` (${vehicles.length})` : ""}</h2>
        <p className="text-xs text-text-secondary" role="status">
          {hasDashboard
            ? "Dữ liệu phương tiện đã tải gần nhất, chưa xác nhận cập nhật trực tiếp."
            : "Chưa xác nhận danh sách phương tiện. Vui lòng chờ hoặc cập nhật lại."}
        </p>
        <div className="flex flex-col gap-2.5">
          {hasDashboard && vehicles.map((v) => (
            <div key={v.id} className="flex flex-col gap-2 rounded-lg bg-surface-bg p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono font-semibold text-primary-navy">{v.plate}</div>
                  <div className="text-xs text-text-secondary">
                    {v.vehicleType === "CAR" ? "Ô tô" : v.vehicleType === "EBIKE" ? "Xe điện" : "Xe máy"}
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  <StatusBadge tone={v.verified ? "success" : "warning"}>
                    {v.verified ? "Đã xác minh" : "Chờ duyệt KYC"}
                  </StatusBadge>
                  {v.theftLocked ? <StatusBadge tone="error">Khóa chống trộm</StatusBadge> : null}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleLock(v.id, !v.theftLocked)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-text-main"
                >
                  {v.theftLocked ? (
                    <>
                      <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Tắt khóa chống trộm</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Bật khóa chống trộm</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemove(v.id)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-error/40 bg-surface px-3 text-xs font-semibold text-error"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Gỡ xe</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={handleAddVehicle}
          className="mt-2 flex flex-col gap-2.5 border-t border-border-default pt-3"
        >
          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-navy">
            <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            <span>Thêm phương tiện mới (gửi duyệt KYC sang Control)</span>
          </div>
          <label className="flex flex-col gap-1 text-xs">
            <span className="sr-only">Biển số xe mới</span>
            <input
              type="text"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="Nhập biển số mới (VD: 29P1-668.88)..."
              className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
            />
          </label>
          <div className="flex gap-2">
            <label className="flex-1 text-xs">
              <span className="sr-only">Loại phương tiện</span>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                aria-label="Chọn loại phương tiện mới"
                className="min-h-[44px] w-full rounded-lg border border-border-strong bg-surface px-3 text-sm"
              >
                <option value="MOTORBIKE">Xe máy</option>
                <option value="CAR">Ô tô</option>
                <option value="EBIKE">Xe điện</option>
              </select>
            </label>
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white"
            >
              Đăng ký xe
            </button>
          </div>
        </form>
      </section>

      <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4 text-body-sm">
        <h2 className="font-title text-card-title">Thông tin tài khoản thật</h2>
        <div className="flex items-center justify-between">
          <span className="text-text-secondary">Email</span>
          <span className="font-mono text-xs">{userEmail || "—"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-text-secondary">Số điện thoại</span>
          <span className="font-mono text-xs">{userPhone || "Chưa thêm số điện thoại"}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-text-secondary">Đặt chỗ đang giữ suất</span>
          <StatusBadge tone={hasDashboard && activeReservationsCount > 0 ? "info" : "neutral"}>
            {hasDashboard ? `${activeReservationsCount} đặt chỗ` : "Chưa xác nhận"}
          </StatusBadge>
        </div>
        {hasDashboard ? (
          <p className="text-xs text-text-secondary">Dữ liệu đặt chỗ đã tải gần nhất, chưa xác nhận cập nhật trực tiếp.</p>
        ) : null}
        <div className="flex items-center justify-between">
          <span className="text-text-secondary">Hạn mức ví trả sau</span>
          <span className="font-mono text-xs font-semibold">{formatVnd(creditSummary.creditLimit)}</span>
        </div>

        <form onSubmit={handleSaveName} className="mt-2 flex gap-2 border-t border-border-default pt-3">
          <input
            type="text"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            aria-label="Họ tên hiển thị"
            placeholder="Cập nhật họ tên hiển thị..."
            className="min-h-[44px] flex-1 rounded-lg border border-border-strong bg-surface px-3 text-xs"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] rounded-lg bg-primary-navy px-3.5 text-xs font-semibold text-white disabled:opacity-50"
          >
            Lưu tên
          </button>
        </form>
      </section>

      <section className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-4">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary-navy" aria-hidden="true" />
          <h2 className="font-title text-card-title">Đổi mật khẩu (thu hồi thiết bị khác)</h2>
        </div>
        <form onSubmit={handleChangePassword} className="flex flex-col gap-2">
          <input
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            aria-label="Mật khẩu hiện tại"
            placeholder="Mật khẩu hiện tại"
            className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
          />
          <input
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            aria-label="Mật khẩu mới (tối thiểu 8 ký tự)"
            placeholder="Mật khẩu mới (tối thiểu 8 ký tự)"
            className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
          >
            Cập nhật mật khẩu mới
          </button>
        </form>
      </section>
    </>
  );
}
