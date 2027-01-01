import type { ApiResult } from "@smartpark/ui";

export interface WalkInBaseEstimate {
  sessionId: string;
  lotId: string;
  vehicleType: "CAR" | "MOTORBIKE" | "BICYCLE" | "EBIKE" | "TRUCK";
  tariffId: string;
  tariffVersion: number;
  entryAt: string;
  quoteAt: string;
  expiresAt: string;
  blockMinutes: number;
  blockPriceVnd: number;
  baseAmountVnd: number;
  basis: "BASE_ONLY";
  pricingStatus: "PENDING_CALCULATION";
  totalFee: null;
  paymentAuthorized: false;
  exitAuthorized: false;
}

const uuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const integer = (value: unknown, min: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min;

function epochMicros(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!parts) return null;
  const whole = Date.parse(parts[1] + "Z");
  if (!Number.isFinite(whole) || new Date(whole).toISOString().slice(0, 19) !== parts[1]) return null;
  const micros = whole * 1000 + Number((parts[2] ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(micros) ? micros : null;
}

/** Same exact shape at BFF and browser boundaries; never infer a payable amount. */
export function parseWalkInBaseEstimate(value: unknown, lotId: string, sessionId: string): WalkInBaseEstimate | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const entry = epochMicros(v.entryAt), quote = epochMicros(v.quoteAt), expires = epochMicros(v.expiresAt);
  if (Object.keys(v).length !== 16 || !uuid(lotId) || !uuid(sessionId) || v.lotId !== lotId || v.sessionId !== sessionId ||
      !uuid(v.tariffId) || !integer(v.tariffVersion, 1) || v.tariffVersion > 2147483647 ||
      !integer(v.blockMinutes, 1) || v.blockMinutes > 2147483647 ||
      !integer(v.blockPriceVnd, 0) || !integer(v.baseAmountVnd, 0) ||
      typeof v.vehicleType !== "string" || !["CAR","MOTORBIKE","BICYCLE","EBIKE","TRUCK"].includes(v.vehicleType) ||
      entry === null || quote === null || expires === null || quote < entry ||
      BigInt(expires) - BigInt(quote) !== BigInt(300_000_000) ||
      v.basis !== "BASE_ONLY" || v.pricingStatus !== "PENDING_CALCULATION" || v.totalFee !== null ||
      v.paymentAuthorized !== false || v.exitAuthorized !== false) return null;
  // Validate the server's supported whole-day ELAPSED_BLOCK arithmetic only.
  // This is not a replacement quote: an inconsistent response is rejected,
  // and no client-derived amount is returned or authorized for payment.
  const elapsed = BigInt(quote) - BigInt(entry);
  const block = BigInt(v.blockMinutes) * BigInt(60_000_000);
  const blocks = (elapsed + block - BigInt(1)) / block;
  if (blocks * BigInt(v.blockPriceVnd) !== BigInt(v.baseAmountVnd)) return null;
  return v as unknown as WalkInBaseEstimate;
}

export async function fetchWalkInBaseEstimate(token: string, lotId: string, sessionId: string): Promise<ApiResult<WalkInBaseEstimate>> {
  if (!uuid(lotId) || !uuid(sessionId)) return {ok:false,status:422};
  try {
    const response = await fetch("/api/backend/api/v1/partner/lots/" + lotId + "/sessions/" + sessionId + "/walk-in-base-estimate", {
      method: "GET", headers: {authorization:"Bearer " + token}, credentials:"omit", cache:"no-store", redirect:"error",
    });
    if (!response.ok) return {ok:false,status:response.status};
    const data = parseWalkInBaseEstimate(await response.json(), lotId, sessionId);
    return response.status===200 && data ? {ok:true,status:200,data} : {ok:false,status:502};
  } catch { return {ok:false,status:0}; }
}
