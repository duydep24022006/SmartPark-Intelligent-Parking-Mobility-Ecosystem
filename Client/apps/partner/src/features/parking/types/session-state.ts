import { formatShortVnTime, type SessionLifecycleState } from "@smartpark/ui";

export type PartnerSessionState = SessionLifecycleState | "CANCELLED";

export interface PartnerSession {
  id: string;
  plate: string;
  customer: string;
  smartId: string;
  entryTime: string;
  fee: number;
  state: PartnerSessionState;
  ticketQrCode: string;
  theftLocked: boolean;
  requiresSmartPassQr: boolean;
  exitQrVerified: boolean;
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
    if (state === null || typeof s.id !== "string" || !s.id || ids.has(s.id) || s.lotId !== lotId ||
        typeof s.plate !== "string" || !s.plate.trim() || typeof s.customerName !== "string" ||
        typeof s.smartId !== "string" || typeof s.entryAt !== "string" || !Number.isFinite(Date.parse(s.entryAt)) ||
        typeof s.totalFee !== "number" || !Number.isSafeInteger(s.totalFee) || s.totalFee < 0 ||
        (s.ticketQrCode != null && typeof s.ticketQrCode !== "string") ||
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
      fee: s.totalFee,
      state,
      ticketQrCode: typeof s.ticketQrCode === "string" ? s.ticketQrCode : `SP-TKT-${s.id.slice(0, 6).toUpperCase()}`,
      theftLocked: s.theftLocked === true,
      requiresSmartPassQr: s.requiresSmartPassQr === true,
      exitQrVerified: s.exitQrVerified === true,
    });
  }
  return result;
}
