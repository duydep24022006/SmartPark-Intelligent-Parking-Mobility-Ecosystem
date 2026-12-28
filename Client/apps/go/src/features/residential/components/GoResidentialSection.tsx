"use client";

import { useState } from "react";
import { Building2 } from "lucide-react";
import { StatusBadge, formatVnd } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";

export function GoResidentialSection({
  onNotice,
}: {
  onNotice: (notice: { tone: "success" | "error"; text: string }) => void;
}) {
  const { residentialOverview, payResidentBillLive } = useGo();
  const [busy, setBusy] = useState(false);

  async function handlePayResidentBill(billId: string) {
    setBusy(true);
    const res = await payResidentBillLive(billId);
    setBusy(false);
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
      <div className="flex items-center gap-2">
        <Building2 className="h-4 w-4 text-primary-navy" aria-hidden="true" />
        <h2 className="font-title text-card-title">Hồ sơ cư dân & Hóa đơn định kỳ</h2>
      </div>
      {residentialOverview.units.length === 0 ? (
        <p className="text-body-sm text-text-secondary">Chưa liên kết căn hộ cư dân nào.</p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {residentialOverview.units.map((u) => (
            <div key={u.residentProfileId} className="rounded-lg bg-surface-bg p-2.5 text-xs">
              <div className="font-semibold text-primary-navy">
                {u.lotName} • Căn hộ {u.unitCode}
              </div>
              <div className="text-text-secondary">
                Chủ hộ: {u.displayName} ({u.status})
              </div>
            </div>
          ))}
        </div>
      )}

      {residentialOverview.bills.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border-default pt-2.5">
          {residentialOverview.bills.map((bill) => (
            <div
              key={bill.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-surface-bg p-3 text-xs"
            >
              <div>
                <div className="font-semibold text-primary-navy">
                  {bill.lotName} ({bill.plate})
                </div>
                <div className="text-text-secondary">
                  Kỳ {bill.periodStart} → {bill.periodEnd}
                </div>
                <div className="font-mono font-semibold text-action-blue">
                  {formatVnd(bill.amountVnd)}
                </div>
              </div>
              {bill.status === "OPEN" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePayResidentBill(bill.id)}
                  className="min-h-[36px] rounded-lg bg-action-blue px-3 font-semibold text-white disabled:opacity-50"
                >
                  Thanh toán
                </button>
              ) : (
                <StatusBadge tone="success">Đã thanh toán</StatusBadge>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
