"use client";

import { useState, type FormEvent } from "react";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";

export default function ControlPasswordPage() {
  const { backendConnected, changeOwnPasswordLive } = useControlRole();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [success, setSuccess] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!backendConnected || busy || success) return;
    setNotice("");
    if (next !== confirm || next === current || next.length < 12 || new TextEncoder().encode(next).length > 72 ||
        !/\p{L}/u.test(next) || !/\p{N}/u.test(next)) {
      setNotice("Mật khẩu mới phải khác mật khẩu hiện tại, trùng xác nhận, từ 12 đến 72 byte, có chữ và số.");
      return;
    }
    setBusy(true);
    try {
      const result = await changeOwnPasswordLive(current, next);
      setNotice(result.message);
      setSuccess(result.ok);
    } finally {
      setCurrent(""); setNext(""); setConfirm(""); setBusy(false);
    }
  }
  return (
    <ControlShell title="Đổi mật khẩu" subtitle="Bảo mật tài khoản của chính bạn">
      <form onSubmit={submit} className="flex max-w-lg flex-col gap-4 rounded-xl border border-border-default bg-surface p-4">
        <p className="text-sm text-text-secondary">Mật khẩu mới khác mật khẩu hiện tại, ít nhất 12 ký tự có chữ và số, tối đa 72 byte. Các phiên đăng nhập khác sẽ bị thu hồi.</p>
        <label className="flex flex-col gap-2 text-sm">Mật khẩu hiện tại
          <input type="password" autoComplete="current-password" required value={current} onChange={e => setCurrent(e.target.value)} className="min-h-[44px] rounded-md border border-border-strong px-3" />
        </label>
        <label className="flex flex-col gap-2 text-sm">Mật khẩu mới
          <input type="password" autoComplete="new-password" required value={next} onChange={e => setNext(e.target.value)} className="min-h-[44px] rounded-md border border-border-strong px-3" />
        </label>
        <label className="flex flex-col gap-2 text-sm">Xác nhận mật khẩu mới
          <input type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} className="min-h-[44px] rounded-md border border-border-strong px-3" />
        </label>
        {notice ? <p role={success ? "status" : "alert"}>{notice}</p> : null}
        <button disabled={!backendConnected || busy || success} type="submit" className="min-h-[44px] rounded-md bg-action-blue px-4 text-white disabled:opacity-50">{busy ? "Đang xử lý…" : "Đổi mật khẩu"}</button>
      </form>
    </ControlShell>
  );
}
