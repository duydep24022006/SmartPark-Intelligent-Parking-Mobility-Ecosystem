import { Radio, ShieldAlert } from "lucide-react";
import type { GateBarrierState } from "../types/gate-lane-state";

interface PartnerLaneBarrierProps {
  barrierState: GateBarrierState;
  autoBarrierEnabled: boolean;
  busy: boolean;
  onToggleAuto: () => void;
  onToggleBarrier: () => void;
}

/** Local visual simulation only. The server remains authoritative for gate actions. */
export function PartnerLaneBarrier({ barrierState, autoBarrierEnabled, busy, onToggleAuto, onToggleBarrier }: PartnerLaneBarrierProps) {
  return (
          <div
            className={`relative overflow-hidden rounded-2xl border-2 p-4 transition-colors ${
              barrierState === "LOCKED_ALERT"
                ? "border-error bg-error-bg/40"
                : barrierState === "OPEN"
                  ? "border-success bg-success-bg/35"
                  : "border-border-strong bg-surface-bg"
            }`}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-primary-navy" aria-hidden="true" />
                <span className="text-xs font-bold uppercase text-primary-navy">
                  Thanh chắn mô phỏng
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoBarrierEnabled}
                onClick={onToggleAuto}
                disabled={busy}
                className={`min-h-11 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  autoBarrierEnabled ? "bg-primary-navy text-white" : "bg-surface-subtle text-text-secondary"
                }`}
              >
                {autoBarrierEnabled ? "Có Barrier" : "Không Barrier"}
              </button>
            </div>

            <div className="relative flex h-28 items-end rounded-xl bg-primary-navy/95 px-5 pb-3 pt-4">
              {/* Đèn tín hiệu */}
              <div className="absolute right-4 top-3 flex items-center gap-2">
                <span
                  className={`h-3.5 w-3.5 rounded-full ${
                    barrierState === "OPEN"
                      ? "bg-emerald-400 shadow-[0_0_10px_#34d399]"
                      : "bg-red-500 shadow-[0_0_10px_#ef4444]"
                  }`}
                />
                <span className="font-mono text-[11px] font-bold text-white">
                  {barrierState === "OPEN"
                    ? "MỞ CỔNG"
                    : barrierState === "LOCKED_ALERT"
                      ? "KHÓA CẢNH BÁO"
                      : "ĐANG ĐÓNG"}
                </span>
              </div>

              {/* Trụ Barrier */}
              <div className="relative z-10 flex h-14 w-9 flex-col items-center justify-center rounded-t-md bg-brand-yellow text-primary-navy shadow">
                <span className="font-mono text-[10px] font-extrabold">SP</span>
              </div>

              {/* Cần gạt Barrier có chuyển động xoay mượt */}
              <div
                style={{
                  transform: barrierState === "OPEN" ? "rotate(-62deg)" : "rotate(0deg)",
                  transformOrigin: "left center",
                  transition: "transform 450ms cubic-bezier(0.22, 1, 0.36, 1)",
                }}
                className={`mb-9 -ml-1 h-2.5 flex-1 rounded-r-full ${
                  barrierState === "OPEN"
                    ? "bg-emerald-400"
                    : barrierState === "LOCKED_ALERT"
                      ? "bg-red-500"
                      : "bg-gradient-to-r from-red-500 via-white to-red-500"
                }`}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-xs">
              <span className="text-text-secondary">
                {barrierState === "LOCKED_ALERT" ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-error">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    Cổng đang bị chặn an ninh
                  </span>
                ) : barrierState === "OPEN" ? (
                  <span className="font-semibold text-success">Thanh chắn đang nâng — Mời xe đi qua</span>
                ) : (
                  <span>Thanh chắn đang hạ chờ xác thực</span>
                )}
              </span>
              <button
                type="button"
                onClick={onToggleBarrier}
                disabled={busy}
                className="min-h-11 rounded border border-border-strong bg-surface px-2.5 py-1 text-[11px] font-semibold text-primary-navy disabled:opacity-50"
              >
                {barrierState === "OPEN" ? "Hạ cần thủ công" : "Nâng cần thử"}
              </button>
            </div>
          </div>

  );
}
