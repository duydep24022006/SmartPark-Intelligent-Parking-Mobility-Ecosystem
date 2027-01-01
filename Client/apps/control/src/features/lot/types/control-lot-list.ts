import type { LiveLotSummary } from "@smartpark/ui";
import { CONTROL_CAPABILITY_KEYS } from "./control-lot-governance";

export type ControlLotListStatus = "idle" | "loading" | "ready" | "empty" | "forbidden" | "error";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const lotTypes = ["HOUSEHOLD", "MINI_APARTMENT", "RESIDENTIAL", "OFFICE", "COMMERCIAL", "PUBLIC"];
const modes = ["MANUAL", "SEMI_AUTOMATED", "AUTOMATED"];
const presets = ["LITE", "STANDARD", "ADVANCED"];
const environments = ["INDOOR", "OUTDOOR"];
const statuses = ["PENDING", "ACTIVE", "SUSPENDED", "CLOSED"];
const countFields = ["capacity", "present", "held", "available", "motorbikeCapacity", "motorbikeAvailable", "carCapacity", "carAvailable"] as const;
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const nonnegativeInteger = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const coordinate = (v: unknown): boolean => v == null || (typeof v === "number" && Number.isFinite(v));

// Control renders and searches this list in more than one screen. A partial or
// ambiguous snapshot must not become usable rows, even when one row looks valid.
export function parseControlLotList(value: unknown): LiveLotSummary[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>(), rows: LiveLotSummary[] = [];
  for (const v of value) {
    if (!object(v) || typeof v.id !== "string" || !uuid.test(v.id) || !text(v.name) || typeof v.address !== "string" || !text(v.partnerName) ||
        !lotTypes.some(t => t === v.lotType) || !modes.some(t => t === v.operatingMode) || !presets.some(t => t === v.uiPreset) ||
        !environments.some(t => t === v.environment) || !statuses.some(t => t === v.status) ||
        !nonnegativeInteger(v.configVersion) || !countFields.every(field => nonnegativeInteger(v[field])) ||
        !coordinate(v.latitude) || !coordinate(v.longitude) || !object(v.capabilities) ||
        Object.keys(v.capabilities).length !== CONTROL_CAPABILITY_KEYS.length) return null;
    const id = v.id.toLowerCase();
    if (seen.has(id)) return null;
    const capabilities: Record<string, boolean> = {};
    for (const key of CONTROL_CAPABILITY_KEYS) {
      const flag = v.capabilities[key];
      if (!Object.hasOwn(v.capabilities, key) || typeof flag !== "boolean") return null;
      capabilities[key] = flag;
    }
    seen.add(id);
    rows.push({ id, name: v.name, address: v.address, partnerName: v.partnerName,
      latitude: typeof v.latitude === "number" ? v.latitude : undefined,
      longitude: typeof v.longitude === "number" ? v.longitude : undefined,
      lotType: v.lotType as LiveLotSummary["lotType"], environment: v.environment as LiveLotSummary["environment"],
      operatingMode: v.operatingMode as LiveLotSummary["operatingMode"], uiPreset: v.uiPreset as LiveLotSummary["uiPreset"],
      status: String(v.status), configVersion: v.configVersion,
      capacity: Number(v.capacity), present: Number(v.present), held: Number(v.held), available: Number(v.available),
      motorbikeCapacity: Number(v.motorbikeCapacity), motorbikeAvailable: Number(v.motorbikeAvailable),
      carCapacity: Number(v.carCapacity), carAvailable: Number(v.carAvailable), capabilities });
  }
  return rows;
}
