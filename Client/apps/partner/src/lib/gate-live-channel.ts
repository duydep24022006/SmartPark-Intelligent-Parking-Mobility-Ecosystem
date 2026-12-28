export type GateDisplayStatus =
  | "IDLE"
  | "ENTRY_WELCOME"
  | "AWAITING_PAYMENT"
  | "PAID_OPEN_BARRIER"
  | "EXITED_GOODBYE"
  | "ALERT_BLOCKED";

export interface GateLiveEvent {
  updatedAt: string;
  lotId: string;
  lotName: string;
  lane: string;
  status: GateDisplayStatus;
  plate: string;
  entryTime: string;
  fee: number;
  sessionCode: string;
  headline: string;
  instruction: string;
  qrPayload?: string;
  qrCaption?: string;
  barrierOpen: boolean;
}

const CHANNEL_NAME = "smartpark-gate-live";
const STORAGE_KEY = "smartpark_gate_live_state";

export function publishGateLiveEvent(event: GateLiveEvent): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(event));
  } catch {
    // Ignore storage quota errors
  }
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(event);
      ch.close();
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

export function readLastGateLiveEvent(): GateLiveEvent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GateLiveEvent;
  } catch {
    return null;
  }
}

export function subscribeGateLiveEvents(onEvent: (event: GateLiveEvent) => void): () => void {
  if (typeof window === "undefined") return () => {};

  const handleStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY && e.newValue) {
      try {
        onEvent(JSON.parse(e.newValue) as GateLiveEvent);
      } catch {
        // Ignore malformed payload
      }
    }
  };
  window.addEventListener("storage", handleStorage);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (ev: MessageEvent<GateLiveEvent>) => {
        if (ev.data && typeof ev.data === "object") {
          onEvent(ev.data);
        }
      };
    } catch {
      channel = null;
    }
  }

  return () => {
    window.removeEventListener("storage", handleStorage);
    if (channel) {
      channel.close();
    }
  };
}
