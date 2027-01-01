import { formatShortVnTime, formatVnd, type SessionLifecycleState, type LivePartnerSession } from "@smartpark/ui";
import { hasConfirmedPricing, parsePartnerPricing, type PartnerPricing } from "./partner-pricing";
export { hasConfirmedPricing, parsePartnerPricing, pendingPricingMessage, type PartnerPricing, type ParkingPricingStatus } from "./partner-pricing";

export type PartnerSessionState = SessionLifecycleState | "CANCELLED";

/** Partner-only wire adaptation while the legacy shared Go/UI types stay untouched. */
export type PartnerSessionApi = Omit<LivePartnerSession, "totalFee"> & {walkInPricing?: boolean} & (
  | { pricingStatus: "PENDING_CALCULATION"; totalFee: null }
  | { pricingStatus?: "LEGACY" | "FINALIZED"; totalFee: number }
);
type PartnerSessionFields = {
  id: string;
  plate: string;
  customer: string;
  smartId: string;
  entryTime: string;
  state: PartnerSessionState;
  ticketQrCode: string;
  theftLocked: boolean;
  requiresSmartPassQr: boolean;
  exitQrVerified: boolean;
  walkInPricing?: boolean;
};
export type PartnerSession = PartnerSessionFields & PartnerPricing;

export function formatPartnerFee(session: PartnerPricing): string {
  return hasConfirmedPricing(session) ? formatVnd(session.fee) : "Chờ tính phí";
}

export function isPartnerSessionClosed(state: PartnerSessionState): boolean {
  return state === "EXITED" || state === "CANCELLED";
}

export function sessionStateFromApi(status: unknown): PartnerSessionState | null {
  switch (status) {
    case "ACTIVE": return "ACTIVE";
    case "AWAITING_PAYMENT": return "AWAITING_PAYMENT";
    case "PAID": return "PAID_PENDING_EXIT";
    case "COMPLETED": return "EXITED";
    case "EXCEPTION": return "EXCEPTION";
    case "CANCELLED": return "CANCELLED";
    default: return null;
  }
}

/** Validate the fields needed by a gate before exposing a current session. */
export function parsePartnerSessions(payload: unknown, lotId: string): PartnerSession[] | null {
  if (!Array.isArray(payload)) return null;
  const result: PartnerSession[] = [];
  const ids = new Set<string>();
  for (const item of payload) {
    if (!item || typeof item !== "object") return null;
    const s: Record<string, unknown> = item;
    const state = sessionStateFromApi(s.status);
    const pricing = parsePartnerPricing(s.pricingStatus, s.totalFee);
    if (state === null || !pricing || (pricing.pricingStatus === "PENDING_CALCULATION" && (state === "PAID_PENDING_EXIT" || state === "EXITED")) || typeof s.id !== "string" || !s.id || ids.has(s.id) || s.lotId !== lotId ||
        typeof s.plate !== "string" || !s.plate.trim() || typeof s.customerName !== "string" ||
        typeof s.smartId !== "string" || typeof s.entryAt !== "string" || !Number.isFinite(Date.parse(s.entryAt)) ||
        (s.ticketQrCode != null && typeof s.ticketQrCode !== "string") ||
        (s.walkInPricing != null && typeof s.walkInPricing !== "boolean") ||
        (s.walkInPricing === true && (pricing.pricingStatus === "LEGACY" ||
          (pricing.pricingStatus === "PENDING_CALCULATION" && s.ticketQrCode != null))) ||
        [s.theftLocked, s.requiresSmartPassQr, s.exitQrVerified].some(value => value != null && typeof value !== "boolean")) {
      return null;
    }
    ids.add(s.id);
    result.push({
      id: s.id,
      plate: s.plate,
      customer: s.customerName,
      smartId: s.smartId,
      entryTime: formatShortVnTime(s.entryAt),
      ...pricing,
      state,
      ticketQrCode: typeof s.ticketQrCode === "string" ? s.ticketQrCode : pricing.pricingStatus === "PENDING_CALCULATION" ? "" : `SP-TKT-${s.id.slice(0, 6).toUpperCase()}`,
      theftLocked: s.theftLocked === true,
      requiresSmartPassQr: s.requiresSmartPassQr === true,
      exitQrVerified: s.exitQrVerified === true,
      walkInPricing: s.walkInPricing === true,
    });
  }
  return result;
}
