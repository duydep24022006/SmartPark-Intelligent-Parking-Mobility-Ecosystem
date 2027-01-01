import { smartParkFetch, type ApiResult } from "@smartpark/ui";

export const VEHICLE_TYPES = ["CAR", "MOTORBIKE", "BICYCLE", "EBIKE", "TRUCK"] as const;
export type VehicleType = typeof VEHICLE_TYPES[number];
export type TariffScope = { lotId: string; operatorId: string; role: "OWNER" | "MANAGER" };
export type TariffVersion = {
  id: string; vehicleType: VehicleType; version: number;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  effectiveFrom: string | null; effectiveTo: string | null;
  ruleType: "ELAPSED_BLOCK" | null;
  blockMinutes: number | null; priceVnd: number | null;
  supported: boolean; unavailableReason: string | null;
};
export type DraftFields = { blockMinutes: number; priceVnd: number; reason: string };
type Expected = { expectedBlockMinutes: number; expectedPriceVnd: number };
type PreviewTimes = { entryAt: string; exitAt: string };
export type TariffAction =
  | { kind: "list" }
  | { kind: "create"; payload: DraftFields & { vehicleType: VehicleType } }
  | { kind: "edit"; id: string; payload: DraftFields & Expected }
  | { kind: "publish"; id: string; payload: Expected & { effectiveFrom: string; reason: string } }
  | { kind: "preview-version"; id: string; payload: PreviewTimes }
  | { kind: "preview-active"; payload: PreviewTimes & { vehicleType: VehicleType } };
export type TariffReceipt = { id: string; version: number; effectiveFrom?: string };
export type TariffSimulation = {
  tariffId: string; vehicleType: VehicleType; version: number;
  entryAt: string; exitAt: string; amountVnd: number; simulation: true;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isVehicleType = (value: unknown): value is VehicleType => VEHICLE_TYPES.some(v => v === value);
const safeInt = (value: unknown, min = 0): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= min;
const iso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const obj = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object";
export function validTariffList(value: unknown): value is TariffVersion[] {
  return Array.isArray(value) && value.every(v => obj(v) && typeof v.id === "string" && uuid.test(v.id) &&
    isVehicleType(v.vehicleType) && safeInt(v.version,1) &&
    (v.status === "DRAFT" || v.status === "PUBLISHED" || v.status === "ARCHIVED") &&
    (v.effectiveFrom === null || iso(v.effectiveFrom)) && (v.effectiveTo === null || iso(v.effectiveTo)) &&
    (v.ruleType === null || v.ruleType === "ELAPSED_BLOCK") &&
    (v.blockMinutes === null || safeInt(v.blockMinutes,1)) && (v.priceVnd === null || safeInt(v.priceVnd)) &&
    typeof v.supported === "boolean" && (v.unavailableReason === null || typeof v.unavailableReason === "string") &&
    (!v.supported || (v.ruleType === "ELAPSED_BLOCK" && safeInt(v.blockMinutes,1) && safeInt(v.priceVnd))));
}
export function validReceipt(value: unknown, action: TariffAction): value is TariffReceipt {
  if (!obj(value) || typeof value.id !== "string" || !uuid.test(value.id) || !safeInt(value.version,1)) return false;
  if ("id" in action && action.id !== value.id) return false;
  return action.kind !== "publish" || (iso(value.effectiveFrom) && Date.parse(value.effectiveFrom) === Date.parse(action.payload.effectiveFrom));
}
export function validSimulation(value: unknown, action: TariffAction): value is TariffSimulation {
  if (action.kind !== "preview-version" && action.kind !== "preview-active") return false;
  return obj(value) && typeof value.tariffId === "string" && uuid.test(value.tariffId) &&
    isVehicleType(value.vehicleType) && safeInt(value.version,1) && safeInt(value.amountVnd) && value.simulation === true &&
    iso(value.entryAt) && iso(value.exitAt) && Date.parse(value.entryAt) === Date.parse(action.payload.entryAt) &&
    Date.parse(value.exitAt) === Date.parse(action.payload.exitAt) &&
    (action.kind !== "preview-version" || action.id === value.tariffId) &&
    (action.kind !== "preview-active" || action.payload.vehicleType === value.vehicleType);
}
export async function sendTariffRequest(token: string, scope: TariffScope, action: TariffAction): Promise<ApiResult<unknown>> {
  if (!uuid.test(scope.lotId) || ("id" in action && !uuid.test(action.id))) return {ok:false,status:422,errorMessage:"Mã bãi hoặc biểu phí không hợp lệ."};
  const base = "/api/v1/partner/lots/" + scope.lotId + "/tariffs";
  switch (action.kind) {
    case "list": return smartParkFetch(base,{token});
    case "create": return smartParkFetch(base,{token,method:"POST",body:action.payload});
    case "edit": return smartParkFetch(base+"/"+action.id,{token,method:"PATCH",body:action.payload});
    case "publish": return smartParkFetch(base+"/"+action.id+"/publish",{token,method:"POST",body:action.payload});
    case "preview-version": return smartParkFetch(base+"/"+action.id+"/preview",{token,method:"POST",body:action.payload});
    case "preview-active": return smartParkFetch(base+"/preview",{token,method:"POST",body:action.payload});
  }
}
