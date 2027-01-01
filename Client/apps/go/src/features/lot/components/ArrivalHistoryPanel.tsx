"use client";

import { useEffect, useId, useRef, useState } from "react";

type Vehicle = "CAR" | "MOTORBIKE";
type CountBand = "FROM_10_TO_24" | "FROM_25_TO_49" | "AT_LEAST_50";
type Result = { status: "INSUFFICIENT_DATA"; countBand: null } | { status: "RECORDED"; countBand: CountBand };
type View = { status: "idle" | "loading" | "error" } | { status: "ready"; result: Result };

const bandLabels: Record<CountBand, string> = {
  FROM_10_TO_24: "10–24 lượt xe",
  FROM_25_TO_49: "25–49 lượt xe",
  AT_LEAST_50: "Từ 50 lượt xe",
};

function readResult(value: unknown): Result | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.status === "INSUFFICIENT_DATA" && v.countBand === null) return { status: "INSUFFICIENT_DATA", countBand: null };
  if (v.status === "RECORDED" &&
      (v.countBand === "FROM_10_TO_24" || v.countBand === "FROM_25_TO_49" || v.countBand === "AT_LEAST_50")) {
    return { status: "RECORDED", countBand: v.countBand };
  }
  return null;
}

export function ArrivalHistoryPanel({ lotId }: { lotId: string }) {
  const id = useId();
  const [vehicle, setVehicle] = useState<Vehicle>("CAR");
  const [hour, setHour] = useState("8");
  const [view, setView] = useState<View>({ status: "idle" });
  const request = useRef<AbortController | null>(null);
  function reset() {
    request.current?.abort();
    request.current = null;
    setView({ status: "idle" });
  }
  useEffect(() => () => request.current?.abort(), []);

  async function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setView({ status: "loading" });
    try {
      const params = new URLSearchParams({ vehicleType: vehicle, hour });
      const response = await fetch(`/api/backend/api/v1/public/lots/${encodeURIComponent(lotId)}/arrival-history?${params}`, {
        cache: "no-store", signal: controller.signal,
      });
      const data = response.ok ? readResult(await response.json()) : null;
      if (!controller.signal.aborted && request.current === controller) {
        setView(data ? { status: "ready", result: data } : { status: "error" });
      }
    } catch {
      if (!controller.signal.aborted && request.current === controller) setView({ status: "error" });
    }
  }

  return (
    <section aria-labelledby={id} onClick={event => event.stopPropagation()}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-surface-subtle p-3">
      <h3 id={id} className="font-semibold text-text-main">Lịch sử xe đến theo khung giờ</h3>
      <p className="text-xs text-text-secondary">
        Tổng lượt xe hệ thống ghi nhận trong 4 tuần trước, cùng thứ và khung giờ (giờ Việt Nam).
        Dữ liệu có thể chưa đầy đủ; không dự báo chỗ trống hay bảo đảm có chỗ khi đến.
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-xs text-text-main">
          Loại xe
          <select className="mt-1 block min-h-11 w-full rounded-md border border-surface-subtle bg-surface-bg p-2"
            value={vehicle} onChange={event => { reset(); setVehicle(event.target.value as Vehicle); }}>
            <option value="CAR">Ô tô</option><option value="MOTORBIKE">Xe máy</option>
          </select>
        </label>
        <label className="min-w-0 text-xs text-text-main">
          Khung giờ
          <select className="mt-1 block min-h-11 w-full rounded-md border border-surface-subtle bg-surface-bg p-2"
            value={hour} onChange={event => { reset(); setHour(event.target.value); }}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>
              {String(h).padStart(2, "0")}:00 – {String(h + 1).padStart(2, "0")}:00
            </option>)}
          </select>
        </label>
      </div>
      <button type="button" disabled={view.status === "loading"} onClick={load}
        className="min-h-11 rounded-md border border-action-blue px-3 text-sm font-semibold text-action-blue disabled:opacity-50">
        {view.status === "loading" ? "Đang tải lịch sử…" : view.status === "error" ? "Thử lại" : "Xem lịch sử"}
      </button>
      <div role="status" aria-live="polite" className="text-sm text-text-main">
        {view.status === "error" ? "Không tải được lịch sử. Vui lòng thử lại." :
          view.status === "ready" ? view.result.status === "INSUFFICIENT_DATA" ?
            "Chưa đủ dữ liệu lịch sử" : `${bandLabels[view.result.countBand]} được ghi nhận trong 4 khung giờ.` : null}
      </div>
    </section>
  );
}
