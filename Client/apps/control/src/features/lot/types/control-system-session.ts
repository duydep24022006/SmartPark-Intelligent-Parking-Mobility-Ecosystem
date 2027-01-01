import type { LiveSystemSession } from "@smartpark/ui";

// Control's read contract: unfinalized booked prices are not payable amounts.
export type ControlSystemSession = Omit<LiveSystemSession, "totalFee" | "pricingStatus"> & {
  totalFee: number | null;
  pricingStatus: "LEGACY" | "PENDING_CALCULATION" | "FINALIZED";
};

export function controlSessionPricing(session: ControlSystemSession) {
  if (session.pricingStatus === "PENDING_CALCULATION") return { kind: "pending" as const, amount: null };
  if ((session.pricingStatus === "LEGACY" || session.pricingStatus === "FINALIZED") &&
      typeof session.totalFee === "number" && Number.isSafeInteger(session.totalFee) && session.totalFee >= 0) {
    return { kind: "confirmed" as const, amount: session.totalFee };
  }
  // Missing discriminator, null/unsafe amount or future status: never manufacture a zero.
  return { kind: "unknown" as const, amount: null };
}

export function controlSessionSearchStatus(session: ControlSystemSession): string {
  const pricing = controlSessionPricing(session);
  return pricing.kind === "pending" ? "Chờ tính phí" :
    pricing.kind === "unknown" ? "Chưa xác nhận phí" : session.status;
}
