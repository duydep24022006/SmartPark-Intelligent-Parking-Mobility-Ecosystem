import type { LivePartnerSummary, LiveKycVehicle, LivePostpaidAccount, LiveDisputeTicket } from "@smartpark/ui";
import type { ControlSystemSession } from "./control-system-session";

export type OverviewSource = "sessions" | "partners" | "kyc" | "postpaid" | "disputes";
export type OverviewReadStatus = "idle" | "loading" | "ready" | "empty" | "forbidden" | "error";
export type OverviewReadStates = Record<OverviewSource, OverviewReadStatus>;
export const OVERVIEW_SOURCES: OverviewSource[] = ["sessions", "partners", "kyc", "postpaid", "disputes"];
export const OVERVIEW_PATHS: Record<OverviewSource, string> = {
  sessions: "/api/v1/super-admin/sessions", partners: "/api/v1/super-admin/partners", kyc: "/api/v1/super-admin/kyc-vehicles",
  postpaid: "/api/v1/super-admin/postpaid", disputes: "/api/v1/super-admin/disputes",
};
export const overviewReadStates = (status: OverviewReadStatus): OverviewReadStates => ({
  sessions: status, partners: status, kyc: status, postpaid: status, disputes: status,
});
export const isOverviewConfirmed = (status: OverviewReadStatus): boolean => status === "ready" || status === "empty";
export function overviewStatusText(status: OverviewReadStatus): string {
  if (status === "loading") return "Đang tải";
  if (status === "forbidden") return "Chưa xác nhận quyền xem";
  if (status === "error") return "Không thể xác nhận dữ liệu";
  if (status === "empty") return "Đã xác nhận danh sách trống";
  if (status === "ready") return "Đã xác nhận dữ liệu tải về";
  return "Chưa xác nhận dữ liệu";
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = (v: unknown): v is string => typeof v === "string" && uuid.test(v);
const text = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const nullableText = (v: unknown): boolean => v == null || typeof v === "string";
const number = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const date = (v: unknown): boolean => typeof v === "string" && Number.isFinite(Date.parse(v));
const nullableDate = (v: unknown): boolean => v == null || date(v);
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === "object" && !Array.isArray(v));
const oneOf = (v: unknown, values: string[]): boolean => typeof v === "string" && values.includes(v);
const validSessionStatuses = ["ACTIVE", "AWAITING_PAYMENT", "PAID", "COMPLETED", "EXCEPTION", "CANCELLED"];
const lotTypes = ["HOUSEHOLD", "MINI_APARTMENT", "RESIDENTIAL", "OFFICE", "COMMERCIAL", "PUBLIC"];

export type OverviewRows =
  | { source: "sessions"; rows: ControlSystemSession[] }
  | { source: "partners"; rows: LivePartnerSummary[] }
  | { source: "kyc"; rows: LiveKycVehicle[] }
  | { source: "postpaid"; rows: LivePostpaidAccount[] }
  | { source: "disputes"; rows: LiveDisputeTicket[] };

// These operational list endpoints are capped (100 sessions / 50 others).
// Require a complete trustworthy list shape before displaying counts; one
// unrecognized row or duplicate identity invalidates the count for that source.
export function parseOverviewRows(source: OverviewSource, value: unknown): OverviewRows | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  for (const row of value) {
    if (!object(row)) return null;
    const key = source === "sessions" || source === "disputes" ? row.id : source === "partners" ? row.lotId : source === "kyc" ? row.vehicleId : row.userId;
    if (!id(key) || seen.has(key.toLowerCase())) return null;
    seen.add(key.toLowerCase());
    switch (source) {
      case "sessions":
        // Pricing fields retain the existing independent unknown-fee parser.
        if (!id(row.lotId) || ![row.lotName, row.plate, row.vehicleType, row.customerName, row.smartId].every(text) ||
            !date(row.entryAt) || !nullableDate(row.paidAt) || !nullableDate(row.exitAt) || !nullableText(row.parkingNote) ||
            !oneOf(row.status, validSessionStatuses)) return null;
        break;
      case "partners":
        // CLOSED is emitted by the backend for closed lots even when the UI type is older.
        if (![row.name, row.ownerName].every(text) || !oneOf(row.lotType, lotTypes) ||
            !oneOf(row.operatingMode, ["MANUAL", "SEMI_AUTOMATED", "AUTOMATED"]) ||
            !oneOf(row.status, ["PENDING_APPROVAL", "ACTIVE", "SUSPENDED", "CLOSED"]) ||
            !number(row.lotsCount) || !number(row.monthlyRevenue)) return null;
        break;
      case "kyc":
        if (![row.smartId, row.ownerName, row.plate, row.vehicleType].every(text) || typeof row.verified !== "boolean" ||
            !oneOf(row.status, ["PENDING", "APPROVED", "REJECTED"])) return null;
        break;
      case "postpaid":
        // Users registered by phone may legitimately have no email.
        if (!id(row.walletId) || ![row.smartId, row.customerName].every(text) || !nullableText(row.email) ||
            typeof row.creditEnabled !== "boolean" || ![row.mainBalance, row.creditLimit, row.creditUsed, row.overdueDays].every(number) ||
            !oneOf(row.creditStatus, ["INACTIVE", "ACTIVE", "OVERDUE", "SUSPENDED"])) return null;
        break;
      case "disputes":
        if (!id(row.userId) || !(row.lotId == null || id(row.lotId)) || ![row.code, row.customerName, row.smartId, row.lotName, row.subject].every(text) ||
            !date(row.createdAt) || !nullableDate(row.closedAt) || !nullableText(row.latestMessage) ||
            typeof row.escalated !== "boolean" || !number(row.messageCount) ||
            !oneOf(row.status, ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"])) return null;
        break;
    }
  }
  switch (source) {
    case "sessions": return { source, rows: value as ControlSystemSession[] };
    case "partners": return { source, rows: value as LivePartnerSummary[] };
    case "kyc": return { source, rows: value as LiveKycVehicle[] };
    case "postpaid": return { source, rows: value as LivePostpaidAccount[] };
    case "disputes": return { source, rows: value as LiveDisputeTicket[] };
  }
}
