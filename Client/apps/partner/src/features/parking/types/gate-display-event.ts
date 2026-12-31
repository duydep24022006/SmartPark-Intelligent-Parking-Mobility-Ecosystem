import type { GateLiveEvent } from "../api/gate-live-channel";

const DISPLAY_STATUSES = ["IDLE", "ENTRY_WELCOME", "AWAITING_PAYMENT", "PAID_OPEN_BARRIER", "EXITED_GOODBYE", "ALERT_BLOCKED"] as const;

// No unused publisher wording, additional raw properties, credentials or nested objects
// are carried in the receiver's display state.
export type DisplayEvent = Omit<GateLiveEvent, "barrierOpen" | "headline" | "instruction"> & {
  timestamp: number;
  barrierOpen: boolean | null;
  expired?: boolean;
};

export function parseDisplayEvent(raw: unknown, now: number): DisplayEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  const timestamp = typeof e.updatedAt === "string" ? Date.parse(e.updatedAt) : NaN;
  const status = DISPLAY_STATUSES.find(status => status === e.status);
  const paymentEvent = status === "AWAITING_PAYMENT" || status === "PAID_OPEN_BARRIER";
  const validFee = typeof e.fee === "number" && Number.isSafeInteger(e.fee) && e.fee >= 0;
  const fee = validFee ? e.fee as number : e.fee === null && !paymentEvent ? null : undefined;
  if (!Number.isFinite(timestamp) || timestamp > now || !status ||
      typeof e.actorId !== "string" || !e.actorId || typeof e.publisherId !== "string" || !e.publisherId ||
      (e.actorRole !== "OWNER" && e.actorRole !== "MANAGER" && e.actorRole !== "GUARD") ||
      typeof e.lotId !== "string" || !e.lotId || typeof e.lotName !== "string" || !e.lotName ||
      typeof e.lane !== "string" || !e.lane || typeof e.plate !== "string" ||
      typeof e.entryTime !== "string" || typeof e.sessionCode !== "string" ||
      fee === undefined) return null;
  return {
    actorId: e.actorId, actorRole: e.actorRole, publisherId: e.publisherId, lotId: e.lotId,
    lotName: e.lotName, lane: e.lane, status, updatedAt: new Date(timestamp).toISOString(),
    timestamp, plate: e.plate, entryTime: e.entryTime, fee, sessionCode: e.sessionCode,
    barrierOpen: typeof e.barrierOpen === "boolean" ? e.barrierOpen : null,
    qrPayload: typeof e.qrPayload === "string" && e.qrPayload ? e.qrPayload : undefined,
    qrCaption: typeof e.qrCaption === "string" ? e.qrCaption : undefined,
  };
}

export function redactExpired(event: DisplayEvent): DisplayEvent {
  return {
    actorId: event.actorId, actorRole: event.actorRole, publisherId: event.publisherId, lotId: event.lotId,
    lotName: event.lotName, lane: event.lane, status: event.status, updatedAt: event.updatedAt,
    timestamp: event.timestamp, expired: true, barrierOpen: null, plate: "", entryTime: "", sessionCode: "", fee: null,
  };
}
