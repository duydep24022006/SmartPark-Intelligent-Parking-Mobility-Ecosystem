// Pure Partner pricing contract. Pending pricing is distinct from an actual zero amount.
export type ParkingPricingStatus = "LEGACY" | "PENDING_CALCULATION" | "FINALIZED";
export type PartnerPricing =
  | { pricingStatus: "PENDING_CALCULATION"; fee: null }
  | { pricingStatus: "LEGACY" | "FINALIZED"; fee: number };

export const pendingPricingMessage = "Phiên chưa tính phí. Chưa thể thu phí hoặc xác nhận xe ra. Tải lại danh sách để kiểm tra kết quả.";

export function parsePartnerPricing(status: unknown, fee: unknown): PartnerPricing | null {
  if (status === "PENDING_CALCULATION") return fee === null ? { pricingStatus: status, fee: null } : null;
  if (status !== undefined && status !== "LEGACY" && status !== "FINALIZED") return null;
  if (typeof fee !== "number" || !Number.isSafeInteger(fee) || fee < 0) return null;
  return { pricingStatus: status === "FINALIZED" ? "FINALIZED" : "LEGACY", fee };
}

export function hasConfirmedPricing<T extends PartnerPricing>(session: T | null | undefined): session is T & { fee: number; pricingStatus: "LEGACY" | "FINALIZED" } {
  return Boolean(session && (session.pricingStatus === "LEGACY" || session.pricingStatus === "FINALIZED") &&
    typeof session.fee === "number" && Number.isSafeInteger(session.fee) && session.fee >= 0);
}
