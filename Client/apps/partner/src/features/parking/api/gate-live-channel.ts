// Local same-origin display channel only; not a device command or security boundary.
// Raw vehicle/QR data is ephemeral and never placed in Web Storage.
export type GateDisplayStatus =
  | "IDLE"
  | "ENTRY_WELCOME"
  | "AWAITING_PAYMENT"
  | "PAID_OPEN_BARRIER"
  | "EXITED_GOODBYE"
  | "ALERT_BLOCKED";

export type GateLiveRole = "OWNER" | "MANAGER" | "GUARD";
export interface GateLiveScope {
  actorId: string;
  actorRole: GateLiveRole;
  lotId: string;
}
export interface GateLivePayload {
  updatedAt: string;
  lotId: string;
  lotName: string;
  lane: string;
  status: GateDisplayStatus;
  plate: string;
  entryTime: string;
  fee: number | null;
  sessionCode: string;
  headline: string;
  instruction: string;
  qrPayload?: string;
  qrCaption?: string;
  barrierOpen: boolean;
}
export interface GateLiveEvent extends GateLivePayload, GateLiveScope {
  publisherId: string;
}
export type GateLiveClear = GateLiveScope & {
  kind: "clear";
  publisherId: string;
  updatedAt?: string;
  reason: "expired" | "scope-ended";
};

const CHANNEL_NAME = "smartpark-gate-live";
const LEGACY_STORAGE_KEY = "smartpark_gate_live_state";
export const GATE_DRIVER_EVENT_MS = 30000;

function removeLegacyPayload() {
  // Delete old persisted raw data without reading or reusing it.
  try { window.localStorage.removeItem(LEGACY_STORAGE_KEY); } catch { /* unavailable */ }
}

function openChannel(): BroadcastChannel | null {
  if (typeof window === "undefined") return null;
  removeLegacyPayload();
  if (typeof BroadcastChannel === "undefined") return null;
  try { return new BroadcastChannel(CHANNEL_NAME); } catch { return null; }
}

const sameScope = (a: GateLiveScope, b: GateLiveScope) =>
  a.actorId === b.actorId && a.actorRole === b.actorRole && a.lotId === b.lotId;
const freshEvent = (event: GateLiveEvent) => {
  const stamp = typeof event.updatedAt === "string" ? Date.parse(event.updatedAt) : NaN;
  const age = Date.now() - stamp;
  return Number.isFinite(stamp) && age >= 0 && age < GATE_DRIVER_EVENT_MS;
};
function post(channel: BroadcastChannel, value: unknown) {
  try { channel.postMessage(value); } catch { /* no persistence fallback */ }
}
function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object");
}
function scopeOf(value: unknown): GateLiveScope | null {
  if (!object(value) || typeof value.actorId !== "string" || !value.actorId ||
      typeof value.lotId !== "string" || !value.lotId ||
      (value.actorRole !== "OWNER" && value.actorRole !== "MANAGER" && value.actorRole !== "GUARD")) return null;
  return { actorId: value.actorId, actorRole: value.actorRole, lotId: value.lotId };
}

export interface GateLivePublisher {
  publish: (event: GateLivePayload) => void;
  close: () => void;
}

/** One publisher per active authenticated G01 scope. Offers carry no vehicle/QR data;
 * a receiver must request its matching actor/role/lot before receiving a targeted reply. */
export function bindGateLivePublisher(scope: GateLiveScope): GateLivePublisher {
  const channel = openChannel();
  if (!channel || typeof globalThis.crypto?.randomUUID !== "function") { channel?.close(); return { publish: () => {}, close: () => {} }; }
  const publisherId = crypto.randomUUID();
  let latest: GateLiveEvent | null = null;
  let expiry: number | undefined;
  let closed = false;
  const clear = (reason: GateLiveClear["reason"]) => {
    if (expiry !== undefined) window.clearTimeout(expiry);
    expiry = undefined;
    const updatedAt = latest?.updatedAt;
    latest = null;
    post(channel, { kind: "clear", ...scope, publisherId, updatedAt, reason } satisfies GateLiveClear);
  };
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (closed || !object(data) || data.kind !== "request" ||
        typeof data.receiverId !== "string" || !data.receiverId ||
        (data.publisherId !== undefined && data.publisherId !== publisherId)) return;
    const requested = scopeOf(data);
    if (!requested || !sameScope(scope, requested) || !latest) return;
    if (!freshEvent(latest)) { clear("expired"); return; }
    post(channel, { kind: "event", receiverId: data.receiverId, event: latest });
  };
  return {
    publish(payload) {
      if (closed || payload.lotId !== scope.lotId) return;
      const event: GateLiveEvent = { ...payload, ...scope, publisherId };
      if (!freshEvent(event)) return;
      if (expiry !== undefined) window.clearTimeout(expiry);
      latest = event;
      expiry = window.setTimeout(() => clear("expired"), Math.max(0, Date.parse(event.updatedAt) + GATE_DRIVER_EVENT_MS - Date.now()));
      post(channel, { kind: "offer", ...scope, publisherId });
    },
    close() {
      if (closed) return;
      closed = true;
      clear("scope-ended");
      channel.onmessage = null;
      channel.close();
    },
  };
}

/** Receiver scopes come only from the currently authenticated operator's verified lot grants. */
export function subscribeGateLiveEvents(
  scopes: readonly GateLiveScope[],
  onEvent: (event: GateLiveEvent) => void,
  onClear: (clear: GateLiveClear) => void,
): () => void {
  const channel = openChannel();
  if (!channel || scopes.length === 0 || typeof globalThis.crypto?.randomUUID !== "function") { channel?.close(); return () => {}; }
  const receiverId = crypto.randomUUID();
  const allowed = (scope: GateLiveScope) => scopes.some(grant => sameScope(grant, scope));
  const request = (scope: GateLiveScope, publisherId?: string) =>
    post(channel, { kind: "request", ...scope, receiverId, ...(publisherId ? { publisherId } : {}) });
  channel.onmessage = ({ data }: MessageEvent<unknown>) => {
    if (!object(data)) return;
    if (data.kind === "offer") {
      const scope = scopeOf(data);
      if (scope && allowed(scope) && typeof data.publisherId === "string") request(scope, data.publisherId);
    } else if (data.kind === "event" && data.receiverId === receiverId && object(data.event)) {
      const scope = scopeOf(data.event);
      if (scope && allowed(scope) && typeof data.event.publisherId === "string") {
        const event = data.event as unknown as GateLiveEvent;
        if (freshEvent(event)) onEvent(event);
      }
    } else if (data.kind === "clear") {
      const scope = scopeOf(data);
      if (scope && allowed(scope) && typeof data.publisherId === "string" &&
          (data.reason === "expired" || data.reason === "scope-ended")) {
        onClear({ ...scope, kind: "clear", publisherId: data.publisherId, reason: data.reason,
          updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : undefined });
      }
    }
  };
  scopes.forEach(scope => request(scope));
  return () => { channel.onmessage = null; channel.close(); };
}
