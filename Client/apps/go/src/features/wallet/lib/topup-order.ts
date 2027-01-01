import type { TopupCatalogPackage, TopupCatalogResponse, TopupOrderResponse, TopupOrderStatus, TopupProvider } from "../types/topup-gateway-contract";

export const PENDING_TOPUP_ORDER_STORAGE_KEY = "smartpark_go_pending_topup_order_id";

const TOPUP_OWNER_KEY = "smartpark_go_topup_owner";
const RETRY_INTENT_KEY = "smartpark_go_topup_retry_intent";
const PENDING_EXPECTATION_KEY = "smartpark_go_pending_topup_expectation";

export interface TopupRetryIntent {
  key: string;
  provider: TopupProvider;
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
  if (!isTopupStorageOwner(owner) || !isValidOrderUuid(intent.key) || !isValidOrderUuid(intent.packageId) || !isTopupProvider(intent.provider)) return false;
  try {
    window.sessionStorage.setItem(RETRY_INTENT_KEY, JSON.stringify({ key: intent.key, provider: intent.provider, packageId: intent.packageId }));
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
        "provider" in value && isTopupProvider(value.provider) &&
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

export interface TopupOrderExpectation {
  orderId: string;
  provider: TopupProvider;
  amount: number;
  bonusAmount: number;
}

export type TopupOrderBinding =
  | { kind: "BOUND"; expectation: TopupOrderExpectation }
  | { kind: "UNBOUND" }
  | { kind: "INVALID" };

function isTopupOrderExpectation(value: unknown): value is TopupOrderExpectation {
  return isRecord(value) && isUuidValue(value.orderId) && isTopupProvider(value.provider) &&
    isMoney(value.amount, true) && isMoney(value.bonusAmount);
}

export function savePendingTopupOrder(owner: string, expectation: TopupOrderExpectation): boolean {
  if (!isTopupStorageOwner(owner) || !isTopupOrderExpectation(expectation)) return false;
  try {
    const previous = readPendingTopupOrderId();
    if (previous && previous !== expectation.orderId) return false;
    // Write the expectation first. A partial second write cannot leave a new ID-only record.
    // Preserve the original UUID key for legacy recovery and rollback compatibility.
    window.sessionStorage.setItem(PENDING_EXPECTATION_KEY, JSON.stringify({
      owner, orderId: expectation.orderId, provider: expectation.provider,
      amount: expectation.amount, bonusAmount: expectation.bonusAmount,
    }));
    window.sessionStorage.setItem(PENDING_TOPUP_ORDER_STORAGE_KEY, expectation.orderId);
    return true;
  } catch {
    return false;
  }
}

export function readPendingTopupOrderId(): string | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_TOPUP_ORDER_STORAGE_KEY);
    if (isValidOrderUuid(raw)) return raw.trim();
    // If writing the legacy UUID key failed after the expectation write, still recover the bound ID.
    const metadata = window.sessionStorage.getItem(PENDING_EXPECTATION_KEY);
    if (!metadata) return null;
    const value: unknown = JSON.parse(metadata);
    return isTopupOrderExpectation(value) && "owner" in value &&
      typeof value.owner === "string" && isTopupStorageOwner(value.owner) ? value.orderId : null;
  } catch {
    return null;
  }
}

export function readPendingTopupOrderBinding(owner: string, orderId: string): TopupOrderBinding {
  if (!isTopupStorageOwner(owner)) return { kind: "INVALID" };
  try {
    const raw = window.sessionStorage.getItem(PENDING_EXPECTATION_KEY);
    if (!raw) return { kind: "UNBOUND" };
    const value: unknown = JSON.parse(raw);
    if (isTopupOrderExpectation(value) && "owner" in value && value.owner === owner) {
      if (value.orderId === orderId) {
        return { kind: "BOUND", expectation: {
          orderId: value.orderId, provider: value.provider, amount: value.amount, bonusAmount: value.bonusAmount,
        } };
      }
      // A valid expectation for another pending ID must not bind this return URL.
      return readPendingTopupOrderId() === orderId ? { kind: "INVALID" } : { kind: "UNBOUND" };
    }
    // Metadata exists but is malformed or belongs to another owner; fail closed for this recovery.
    return { kind: "INVALID" };
  } catch {
    return { kind: "INVALID" };
  }
}

export function clearPendingTopupOrderId(): void {
  for (const key of [PENDING_TOPUP_ORDER_STORAGE_KEY, PENDING_EXPECTATION_KEY]) {
    try { window.sessionStorage.removeItem(key); } catch { /* no storage */ }
  }
}

export function matchesTopupOrderBinding(value: unknown, orderId: string, binding: TopupOrderBinding): value is TopupOrderResponse {
  if (binding.kind === "INVALID") return false;
  if (binding.kind === "UNBOUND") return isValidTopupOrder(value) && value.orderId === orderId;
  const expected = binding.expectation;
  return expected.orderId === orderId && isValidTopupOrder(value, expected.provider) &&
    value.orderId === orderId && value.amount === expected.amount && value.bonusAmount === expected.bonusAmount;
}

export function isTopupProvider(value: unknown): value is TopupProvider {
  return value === "VNPAY" || value === "MOMO";
}

export function isTopupPackageEligible(pkg: TopupCatalogPackage, provider: TopupProvider): boolean {
  return pkg.eligibleProviders === undefined
    ? provider === "VNPAY"
    : pkg.eligibleProviders.includes(provider);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMoney(value: unknown, positive = false): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= (positive ? 1 : 0);
}

function isUuidValue(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && isValidOrderUuid(value);
}

export function isValidTopupCatalog(value: unknown): value is TopupCatalogResponse {
  if (!isRecord(value) || !Array.isArray(value.channels) || !Array.isArray(value.packages)) return false;
  const channels = value.channels;
  const packages = value.packages;
  return channels.every(c => isRecord(c) && typeof c.provider === "string" && c.provider.length > 0 &&
      typeof c.displayName === "string" && c.displayName.trim().length > 0) &&
    new Set(channels.map(c => c.provider)).size === channels.length &&
    packages.every(p => isRecord(p) && isUuidValue(p.packageId) && isMoney(p.amount, true) &&
      isMoney(p.bonusAmount) && (p.eligibleProviders === undefined ||
        (Array.isArray(p.eligibleProviders) && p.eligibleProviders.every(isTopupProvider)))) &&
    new Set(packages.map(p => p.packageId)).size === packages.length;
}

export function isValidTopupOrder(value: unknown, expectedProvider?: TopupProvider): value is TopupOrderResponse {
  if (!isRecord(value) || !isUuidValue(value.orderId) ||
      typeof value.status !== "string" ||
      !["PENDING", "SUCCESS", "FAILED", "CANCELLED", "EXPIRED", "DISPUTED"].includes(value.status) || !isMoney(value.amount, true) || !isMoney(value.bonusAmount) ||
      typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt)) ||
      (value.checkoutUrl !== undefined && value.checkoutUrl !== null && typeof value.checkoutUrl !== "string")) return false;
  // Old server DTOs omitted provider for VNPAY. MOMO must always state its provider.
  if (value.provider !== undefined && !isTopupProvider(value.provider)) return false;
  return expectedProvider === undefined || (value.provider ?? "VNPAY") === expectedProvider;
}

export function safeSandboxCheckoutUrl(raw: string | null | undefined, provider: TopupProvider = "VNPAY"): string | null {
  if (!raw || !isTopupProvider(provider) || raw !== raw.trim() || /[\\\s\x00-\x1f\x7f]/.test(raw)) return null;
  const hosts = provider === "MOMO" ? ["test-payment.momo.vn"] : ["sandbox.vnpayment.vn", "sandbox.vnpaytest.vn"];
  try {
    const parsed = new URL(raw);
    // The literal authority check also rejects explicit default ports and encoded/lookalike hosts.
    if (parsed.protocol !== "https:" || !hosts.includes(parsed.hostname) ||
        parsed.username || parsed.password || parsed.port ||
        !raw.toLowerCase().startsWith("https://" + parsed.hostname + "/")) return null;
    if (provider === "VNPAY" && (parsed.pathname !== "/paymentv2/vpcpay.html" || parsed.hash ||
        !raw.toLowerCase().startsWith("https://" + parsed.hostname + "/paymentv2/vpcpay.html"))) return null;
    return parsed.href;
  } catch {
    return null;
  }
}
