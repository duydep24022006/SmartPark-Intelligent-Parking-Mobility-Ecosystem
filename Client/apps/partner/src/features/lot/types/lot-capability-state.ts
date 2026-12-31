// The backend returns a complete canonical capability snapshot. Never turn
// missing/malformed fields into disabled capabilities or an invented version.
import type { LiveCapabilitiesResponse } from "@smartpark/ui";

export const CAPABILITY_KEYS = [
  "MANUAL_ENTRY", "QR_SCAN", "PHOTO_CAPTURE", "RESIDENT_MANAGEMENT", "MONTHLY_PASS",
  "GUEST_PARKING", "CASH_PAYMENT", "WALLET_PAYMENT", "RESERVATION", "SHIFT_MANAGEMENT",
  "MULTI_GATE", "ALPR", "AUTO_BARRIER",
] as const;
export type CapabilityKey = typeof CAPABILITY_KEYS[number];
export type CapabilityScope = { lotId: string; operatorId: string; role: "OWNER"; expectedVersion: number };
export type CapabilityUpdate = {
  operatingMode: LiveCapabilitiesResponse["operatingMode"];
  uiPreset: LiveCapabilitiesResponse["uiPreset"];
  capabilities: Record<CapabilityKey, boolean>;
  reason: string;
};
export type CapabilityMutationResult = { ok: boolean; message: string; data?: LiveCapabilitiesResponse };
const MODES = ["MANUAL", "SEMI_AUTOMATED", "AUTOMATED"];
const PRESETS = ["LITE", "STANDARD", "ADVANCED"];
const own = (x: object, k: string) => Object.hasOwn(x, k);
const obj = (x: unknown): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x));
function isKey(value: unknown): value is CapabilityKey {
  return typeof value === "string" && CAPABILITY_KEYS.some(key => key === value);
}
export function parseLotCapabilities(value: unknown, lotId: string): LiveCapabilitiesResponse | null {
  if (!obj(value) || value.lotId !== lotId || !Number.isSafeInteger(value.configVersion) || Number(value.configVersion) < 1 ||
      !MODES.some(mode => mode === value.operatingMode) || !PRESETS.some(preset => preset === value.uiPreset) ||
      !Array.isArray(value.capabilities) || value.capabilities.length !== CAPABILITY_KEYS.length ||
      !["lotName", "lotStatus", "lotType", "environment", "updatedAtUtc"].every(key =>
        typeof value[key] === "string" && String(value[key]).trim() !== "") ||
      !Number.isFinite(Date.parse(String(value.updatedAtUtc)))) return null;
  const seen = new Set<CapabilityKey>(), capabilities: LiveCapabilitiesResponse["capabilities"] = [];
  for (const item of value.capabilities) {
    if (!obj(item) || !isKey(item.capability) || seen.has(item.capability) || typeof item.enabled !== "boolean" ||
        !Number.isSafeInteger(item.version) || Number(item.version) < 0) return null;
    seen.add(item.capability);
    capabilities.push({ capability: item.capability, enabled: item.enabled, version: Number(item.version) });
  }
  return { lotId, lotName: String(value.lotName), lotStatus: String(value.lotStatus),
    lotType: String(value.lotType), environment: String(value.environment),
    operatingMode: value.operatingMode as LiveCapabilitiesResponse["operatingMode"],
    uiPreset: value.uiPreset as LiveCapabilitiesResponse["uiPreset"], configVersion: Number(value.configVersion),
    capabilities, updatedAtUtc: String(value.updatedAtUtc) };
}
export function capabilityMap(snapshot: LiveCapabilitiesResponse): Record<CapabilityKey, boolean> {
  return Object.fromEntries(snapshot.capabilities.map(item => [item.capability, item.enabled])) as Record<CapabilityKey, boolean>;
}
export function validCapabilityUpdate(value: CapabilityUpdate): boolean {
  return MODES.includes(value.operatingMode) && PRESETS.includes(value.uiPreset) &&
    typeof value.reason === "string" && value.reason.trim().length >= 5 && value.reason.trim().length <= 300 &&
    obj(value.capabilities) && Object.keys(value.capabilities).length === CAPABILITY_KEYS.length &&
    CAPABILITY_KEYS.every(key => own(value.capabilities, key) && typeof value.capabilities[key] === "boolean");
}
export function confirmedCapabilityReceipt(value: unknown, scope: CapabilityScope, update: CapabilityUpdate): LiveCapabilitiesResponse | null {
  const receipt = parseLotCapabilities(value, scope.lotId);
  if (!receipt || receipt.configVersion !== scope.expectedVersion + 1 ||
      receipt.operatingMode !== update.operatingMode || receipt.uiPreset !== update.uiPreset ||
      !receipt.capabilities.every(item => item.enabled === update.capabilities[item.capability as CapabilityKey])) return null;
  return receipt;
}
