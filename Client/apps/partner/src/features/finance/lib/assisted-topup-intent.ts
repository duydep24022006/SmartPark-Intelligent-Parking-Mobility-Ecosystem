export type TopupPayload = { recipientSmartId: string; amount: number; note?: string };
export type PendingTopupIntent = { key: string; fingerprint: string; blocked?: true };
const PREFIX = "smartpark.partner.assisted.v1.";
const KEY_PATTERN = /^PT-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

// No recipient SmartID, note, operator ID or lot ID is persisted in clear text.
// sessionStorage provides recovery in this tab across reload, not across devices.
export async function intentScope(lotId: string, operatorId: string): Promise<string> {
  return PREFIX + await sha256(JSON.stringify([lotId, operatorId]));
}

export function normalizeTopupPayload(recipient: string, amount: number, note: string): TopupPayload {
  return { recipientSmartId: recipient.trim().toUpperCase(), amount, note: note.trim() || undefined };
}

export async function makeIntent(payload: TopupPayload, scope: string, previous?: PendingTopupIntent | null): Promise<PendingTopupIntent> {
  const key = previous?.key ?? `PT-${crypto.randomUUID()}`;
  const fingerprint = await sha256(JSON.stringify([scope, key, payload.recipientSmartId, payload.amount, payload.note ?? ""]));
  return { key, fingerprint };
}

export function readIntent(scope: string): PendingTopupIntent | null {
  const raw = sessionStorage.getItem(scope);
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || !("key" in value) || !("fingerprint" in value) ||
      typeof value.key !== "string" || !KEY_PATTERN.test(value.key) ||
      typeof value.fingerprint !== "string" || !FINGERPRINT_PATTERN.test(value.fingerprint) ||
      ("blocked" in value && value.blocked !== true)) {
    throw new Error("Invalid pending assisted top-up intent");
  }
  return { key: value.key, fingerprint: value.fingerprint, ...("blocked" in value ? { blocked: true as const } : {}) };
}

export function sameIntent(a: PendingTopupIntent | null, b: PendingTopupIntent): boolean {
  return Boolean(a && a.key === b.key && a.fingerprint === b.fingerprint);
}

export function persistIntent(scope: string, intent: PendingTopupIntent): void {
  const previous = readIntent(scope);
  if (previous && (!sameIntent(previous, intent) || previous.blocked)) throw new Error("Unresolved assisted top-up exists");
  sessionStorage.setItem(scope, JSON.stringify(intent));
  const saved = readIntent(scope);
  if (!sameIntent(saved, intent) || saved?.blocked !== intent.blocked) throw new Error("Cannot recover assisted top-up");
}

export function clearConfirmedIntent(scope: string, intent: PendingTopupIntent): void {
  const previous = readIntent(scope);
  if (!sameIntent(previous, intent) || previous?.blocked) throw new Error("Pending assisted top-up changed");
  sessionStorage.removeItem(scope);
  if (readIntent(scope)) throw new Error("Cannot clear confirmed assisted top-up");
}
