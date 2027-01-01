import type { LiveFinanceOverview } from "@smartpark/ui";

export type FinanceReadState = "idle" | "loading" | "ready" | "forbidden" | "error";
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
const money = (value: unknown): value is number => integer(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const uuid = (value: unknown): boolean => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const instant = (value: unknown): boolean => typeof value === "string" && Number.isFinite(Date.parse(value));
const persistedSettlementStatuses = new Set(["DRAFT", "LOCKED", "APPROVED", "PAID"]);

function validSettlementIdentity(item: Record<string, unknown>): boolean {
  // The overview excludes CANCELLED rows and emits real settlement IDs only
  // for persisted records. Synthetic current balances have an explicit null ID.
  if (typeof item.status !== "string" || !money(item.unsettledNetAmount)) return false;
  if (persistedSettlementStatuses.has(item.status)) return uuid(item.settlementId);
  if (item.settlementId !== null) return false;
  return item.status === "PENDING_SETTLEMENT" ? item.unsettledNetAmount > 0 :
    item.status === "NO_UNSETTLED_BALANCE" && item.unsettledNetAmount === 0;
}

export function parseControlFinance(value: unknown): LiveFinanceOverview | null {
  if (!record(value) || typeof value.commissionRatePercent !== "number" || !Number.isFinite(value.commissionRatePercent) ||
      value.commissionRatePercent < 0 || value.commissionRatePercent > 100 ||
      !money(value.totalGrossVnd) || !money(value.totalCommissionVnd) || !money(value.totalNetPayoutVnd) ||
      !money(value.totalPaidOutVnd) || value.totalPaidOutVnd > value.totalNetPayoutVnd ||
      !Array.isArray(value.settlements) || !Array.isArray(value.recentLedger)) return null;
  const lots = new Set<string>(), ledger = new Set<string>();
  for (const item of value.settlements) {
    if (!record(item) || !uuid(item.lotId) || typeof item.lotId !== "string" || lots.has(item.lotId) ||
        !validSettlementIdentity(item) || !text(item.lotName) || !text(item.ownerName) ||
        !money(item.grossAmount) || !money(item.commissionAmount) || !money(item.netPayoutAmount) ||
        (item.transferRef !== null && typeof item.transferRef !== "string") ||
        (item.paidAt !== null && !instant(item.paidAt))) return null;
    lots.add(item.lotId);
  }
  for (const item of value.recentLedger) {
    if (!record(item) || !uuid(item.id) || typeof item.id !== "string" || ledger.has(item.id) ||
        !instant(item.createdAt) || !text(item.smartId) || !text(item.customerName) ||
        !text(item.balanceType) || !text(item.type) || !integer(item.delta) || !integer(item.balanceAfter)) return null;
    ledger.add(item.id);
  }
  return value as unknown as LiveFinanceOverview;
}
