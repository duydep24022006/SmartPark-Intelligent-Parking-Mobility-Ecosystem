"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Ticket } from "lucide-react";
import { StatusBadge, formatShortVnTime, formatVnd } from "@smartpark/ui";
import { useGo } from "@/components/GoContext";

export function GoPassesSection({
  onNotice,
}: {
  onNotice: (notice: { tone: "success" | "error"; text: string }) => void;
}) {
  const { vehicles, passesOverview, purchasePassLive } = useGo();
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [selectedVehicleId, setSelectedVehicleId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!selectedVehicleId && vehicles.length > 0) {
      setSelectedVehicleId(vehicles[0]!.id);
    }
  }, [vehicles, selectedVehicleId]);

  useEffect(() => {
    if (!selectedPlanId && passesOverview.availablePlans.length > 0) {
      setSelectedPlanId(passesOverview.availablePlans[0]!.id);
    }
  }, [passesOverview.availablePlans, selectedPlanId]);

  async function handlePurchasePass(e: FormEvent) {
    e.preventDefault();
    if (!selectedPlanId || !selectedVehicleId) {
      onNotice({ tone: "error", text: "Vui lòng chọn gói vé tháng và phương tiện phù hợp." });
      return;
    }
    setBusy(true);
    const res = await purchasePassLive(selectedPlanId, selectedVehicleId);
    setBusy(false);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
      <div className="flex items-center gap-2">
        <Ticket className="h-4 w-4 text-action-blue" aria-hidden="true" />
        <h2 className="font-title text-card-title">
          Vé tháng của tôi ({passesOverview.myPasses.length})
        </h2>
      </div>
      {passesOverview.myPasses.length === 0 ? (
        <p className="text-body-sm text-text-secondary">Bạn chưa kích hoạt gói vé tháng nào.</p>
      ) : (
        <div className="flex flex-col gap-2">
          {passesOverview.myPasses.map((p) => (
            <div key={p.id} className="rounded-lg bg-surface-bg p-3 text-body-sm">
              <div className="flex items-center justify-between">
                <strong className="text-primary-navy">{p.planName}</strong>
                <StatusBadge tone={p.status === "ACTIVE" ? "success" : "neutral"}>
                  {p.status}
                </StatusBadge>
              </div>
              <div className="mt-1 text-xs text-text-secondary">
                {p.lotName} • Biển số <span className="font-mono font-semibold">{p.plate}</span>
              </div>
              <div className="text-xs text-text-secondary">
                Hiệu lực tới: {formatShortVnTime(p.validUntil)}
              </div>
            </div>
          ))}
        </div>
      )}

      {passesOverview.availablePlans.length > 0 ? (
        <form
          onSubmit={handlePurchasePass}
          className="mt-2 flex flex-col gap-2 border-t border-border-default pt-3 text-xs"
        >
          <div className="font-semibold text-primary-navy">Đăng ký mua gói vé tháng bằng ví</div>
          <select
            value={selectedPlanId}
            onChange={(e) => setSelectedPlanId(e.target.value)}
            className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
          >
            {passesOverview.availablePlans.map((plan) => (
              <option key={plan.id} value={plan.id}>
                {plan.lotName} — {plan.name} ({formatVnd(plan.price)} / {plan.validDays} ngày)
              </option>
            ))}
          </select>
          <select
            value={selectedVehicleId}
            onChange={(e) => setSelectedVehicleId(e.target.value)}
            className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
          >
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.plate} ({v.vehicleType})
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
          >
            Mua & kích hoạt vé tháng ngay
          </button>
        </form>
      ) : null}
    </section>
  );
}
