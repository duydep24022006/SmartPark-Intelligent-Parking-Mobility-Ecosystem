import type { LiveCapabilitiesResponse, LotType } from "@smartpark/ui";

export const CONTROL_CAPABILITY_KEYS = [
  "MANUAL_ENTRY", "QR_SCAN", "PHOTO_CAPTURE", "RESIDENT_MANAGEMENT", "MONTHLY_PASS",
  "GUEST_PARKING", "CASH_PAYMENT", "WALLET_PAYMENT", "RESERVATION", "SHIFT_MANAGEMENT",
  "MULTI_GATE", "ALPR", "AUTO_BARRIER",
] as const;
export type CapabilityKey = typeof CONTROL_CAPABILITY_KEYS[number];
export type GovernanceSnapshot = LiveCapabilitiesResponse & { lotType: LotType };
export type GovernanceUpdate = {
  lotType: LotType;
  operatingMode: LiveCapabilitiesResponse["operatingMode"];
  uiPreset: LiveCapabilitiesResponse["uiPreset"];
  capabilities: Record<CapabilityKey, boolean>;
  reason: string;
};
export type GovernanceRead = { lotId: string; status: "idle" | "loading" | "ready" | "forbidden" | "error"; snapshot: GovernanceSnapshot | null };
const types: LotType[] = ["HOUSEHOLD", "MINI_APARTMENT", "RESIDENTIAL", "OFFICE", "COMMERCIAL", "PUBLIC"];
const modes = ["MANUAL", "SEMI_AUTOMATED", "AUTOMATED"];
const presets = ["LITE", "STANDARD", "ADVANCED"];
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const key = (value: unknown): value is CapabilityKey => CONTROL_CAPABILITY_KEYS.some(k => k === value);

export function parseGovernance(value: unknown, lotId: string): GovernanceSnapshot | null {
  if (!object(value) || value.lotId !== lotId || !Number.isSafeInteger(value.configVersion) || Number(value.configVersion) < 1 ||
      !types.some(t => t === value.lotType) || !modes.some(m => m === value.operatingMode) || !presets.some(p => p === value.uiPreset) ||
      !["lotName", "lotStatus", "environment", "updatedAtUtc"].every(k => typeof value[k] === "string" && String(value[k]).trim() !== "") ||
      !Number.isFinite(Date.parse(String(value.updatedAtUtc))) || !Array.isArray(value.capabilities) || value.capabilities.length !== CONTROL_CAPABILITY_KEYS.length) return null;
  const seen = new Set<CapabilityKey>(), capabilities: GovernanceSnapshot["capabilities"] = [];
  for (const item of value.capabilities) {
    if (!object(item) || !key(item.capability) || seen.has(item.capability) || typeof item.enabled !== "boolean" ||
        !Number.isSafeInteger(item.version) || Number(item.version) < 0) return null;
    seen.add(item.capability);
    capabilities.push({ capability: item.capability, enabled: item.enabled, version: Number(item.version) });
  }
  return { lotId, lotName: String(value.lotName), lotStatus: String(value.lotStatus), environment: String(value.environment),
    updatedAtUtc: String(value.updatedAtUtc), lotType: value.lotType as LotType, operatingMode: value.operatingMode as GovernanceSnapshot["operatingMode"],
    uiPreset: value.uiPreset as GovernanceSnapshot["uiPreset"], configVersion: Number(value.configVersion), capabilities };
}

export const governanceFlags = (snapshot: GovernanceSnapshot): Record<CapabilityKey, boolean> =>
  Object.fromEntries(snapshot.capabilities.map(item => [item.capability, item.enabled])) as Record<CapabilityKey, boolean>;

export function validGovernanceUpdate(update: GovernanceUpdate): boolean {
  return types.includes(update.lotType) && modes.includes(update.operatingMode) && presets.includes(update.uiPreset) &&
    typeof update.reason === "string" && update.reason.trim().length >= 5 && update.reason.trim().length <= 300 &&
    object(update.capabilities) && Object.keys(update.capabilities).length === CONTROL_CAPABILITY_KEYS.length &&
    CONTROL_CAPABILITY_KEYS.every(k => Object.hasOwn(update.capabilities, k) && typeof update.capabilities[k] === "boolean");
}

export function confirmedGovernanceReceipt(value: unknown, lotId: string, version: number, update: GovernanceUpdate): GovernanceSnapshot | null {
  const parsed = parseGovernance(value, lotId);
  return parsed && parsed.configVersion === version + 1 && parsed.lotType === update.lotType &&
    parsed.operatingMode === update.operatingMode && parsed.uiPreset === update.uiPreset &&
    parsed.capabilities.every(c => c.enabled === update.capabilities[c.capability as CapabilityKey]) ? parsed : null;
}
