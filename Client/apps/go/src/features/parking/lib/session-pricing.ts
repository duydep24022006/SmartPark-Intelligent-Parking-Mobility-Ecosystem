import type { LiveGoDashboard } from "@smartpark/ui";

export type GoPricingStatus = "LEGACY" | "PENDING_CALCULATION" | "FINALIZED";

// Go-specific additive API contract; an older deployment may omit the pricing status.
// Do not loosen the shared Partner/Control session types while their adapters evolve.
export type GoDashboardSession = Omit<LiveGoDashboard["sessions"][number], "totalFee"> & {
  totalFee: number | null;
  pricingStatus?: GoPricingStatus;
};
export type GoDashboard = Omit<LiveGoDashboard, "sessions"> & { sessions: GoDashboardSession[] };

export type SessionPricingFreshness = "idle" | "loading" | "ready" | "error";

export type SessionFee =
  | { kind: "known"; amount: number }
  | { kind: "pending" | "unconfirmed"; amount: null; label: string };

/** Never coerce null into zero or trust a contradictory pending price. */
export function readSessionFee(amount: unknown, status: unknown, freshness: SessionPricingFreshness = "ready"): SessionFee {
  if (freshness !== "ready") return {kind: "unconfirmed", amount: null, label: freshness === "loading" ? "Đang cập nhật phí" : "Chưa xác nhận phí"};
  if (status === "PENDING_CALCULATION") return {kind: "pending", amount: null, label: "Chưa tính phí"};
  if ((status === undefined || status === "LEGACY" || status === "FINALIZED") &&
      typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0) {
    return {kind: "known", amount};
  }
  return {kind: "unconfirmed", amount: null, label: "Chưa xác nhận phí"};
}
