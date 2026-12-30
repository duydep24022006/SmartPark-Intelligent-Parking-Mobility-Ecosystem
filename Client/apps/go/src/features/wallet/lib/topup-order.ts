import type { TopupOrderStatus } from "../types/topup-gateway-contract";

export const PENDING_TOPUP_ORDER_STORAGE_KEY = "smartpark_go_pending_topup_order_id";

const TOPUP_OWNER_KEY = "smartpark_go_topup_owner";
const RETRY_INTENT_KEY = "smartpark_go_topup_retry_intent";

export interface TopupRetryIntent {
  key: string;
  provider: "VNPAY";
  packageId: string;
}

export function clearTopupRetryIntent(): void {
  try { window.sessionStorage.removeItem(RETRY_INTENT_KEY); } catch { /* no storage */ }
}

export function clearTopupRecovery(): void {
  clearPendingTopupOrderId();
  clearTopupRetryIntent();
  try { window.sessionStorage.removeItem(TOPUP_OWNER_KEY); } catch { /* no storage */ }
}

export function isTopupStorageOwner(owner: string): boolean {
  try { return Boolean(owner && owner !== "-" && owner !== "—" && window.sessionStorage.getItem(TOPUP_OWNER_KEY) === owner); }
  catch { return false; }
}

export function ensureTopupStorageOwner(owner: string): boolean {
  if (!owner || owner === "-" || owner === "—") return false;
  try {
    if (window.sessionStorage.getItem(TOPUP_OWNER_KEY) !== owner) {
      clearTopupRecovery();
      window.sessionStorage.setItem(TOPUP_OWNER_KEY, owner);
    }
    return true;
  } catch { return false; }
}

export function saveTopupRetryIntent(owner: string, intent: TopupRetryIntent): boolean {
  if (!isTopupStorageOwner(owner) || !isValidOrderUuid(intent.key) || !isValidOrderUuid(intent.packageId)) return false;
  try {
    window.sessionStorage.setItem(RETRY_INTENT_KEY, JSON.stringify(intent));
    return true;
  } catch { return false; }
}

export function readTopupRetryIntent(owner: string): TopupRetryIntent | null {
  if (!isTopupStorageOwner(owner)) return null;
  try {
    const raw = window.sessionStorage.getItem(RETRY_INTENT_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value === "object" && value !== null &&
        "key" in value && typeof value.key === "string" && isValidOrderUuid(value.key) &&
        "provider" in value && value.provider === "VNPAY" &&
        "packageId" in value && typeof value.packageId === "string" && isValidOrderUuid(value.packageId)) {
      return { key: value.key, provider: value.provider, packageId: value.packageId };
    }
    return null;
  } catch { return null; }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidOrderUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_PATTERN.test(value.trim()));
}

export function isTerminalTopupOrderStatus(status: TopupOrderStatus): boolean {
  return (
    status === "SUCCESS" ||
    status === "FAILED" ||
    status === "CANCELLED" ||
    status === "EXPIRED" ||
    status === "DISPUTED"
  );
}

/**
 * Generates an OpenAPI-compliant Idempotency-Key (<= 64 ASCII chars, RFC 4122 UUID = 36 chars).
 */
export function generateTopupIntentKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = ((bytes[6] ?? 0) & 15) | 64;
  bytes[8] = ((bytes[8] ?? 0) & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
}

export function savePendingTopupOrderId(orderId: string): boolean {
  if (!isValidOrderUuid(orderId)) return false;
  try {
    window.sessionStorage.setItem(PENDING_TOPUP_ORDER_STORAGE_KEY, orderId.trim());
    return true;
  } catch {
    return false;
  }
}

export function readPendingTopupOrderId(): string | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_TOPUP_ORDER_STORAGE_KEY);
    return isValidOrderUuid(raw) ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function clearPendingTopupOrderId(): void {
  try {
    window.sessionStorage.removeItem(PENDING_TOPUP_ORDER_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}


export function safeSandboxCheckoutUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" || parsed.hostname !== "sandbox.vnpayment.vn" ||
        parsed.username || parsed.password || parsed.port ||
        !/^https:\/\/sandbox\.vnpayment\.vn(?:\/|\?|#)/i.test(raw)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}
