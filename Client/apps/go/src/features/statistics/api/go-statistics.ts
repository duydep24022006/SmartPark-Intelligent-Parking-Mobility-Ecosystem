export type StatisticsPeriod = "7D" | "30D" | "90D";
export interface ReservationCounts {
  pending: number; confirmed: number; checkedIn: number; cancelled: number; expired: number; noShow: number;
}
export interface WalletMovement {
  mainInVnd: string; mainOutVnd: string; bonusInVnd: string; bonusOutVnd: string;
  creditIncreaseVnd: string; creditDecreaseVnd: string;
}
export interface GoStatistics {
  period: StatisticsPeriod;
  from: string;
  checkedAt: string;
  recordedEntries: number;
  completedExits: number;
  reservations: ReservationCounts;
  wallet: WalletMovement | null;
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const vnd = (v: unknown): v is string => typeof v === "string" && /^(0|[1-9]\d{0,39})$/.test(v);
const reservationKeys = ["pending", "confirmed", "checkedIn", "cancelled", "expired", "noShow"] as const;
const walletKeys = ["mainInVnd", "mainOutVnd", "bonusInVnd", "bonusOutVnd", "creditIncreaseVnd", "creditDecreaseVnd"] as const;

export function readGoStatistics(value: unknown, period: StatisticsPeriod): GoStatistics | null {
  if (!record(value) || value.period !== period || typeof value.from !== "string" ||
      typeof value.checkedAt !== "string" || !count(value.recordedEntries) || !count(value.completedExits)) return null;
  if (Object.keys(value).length !== 7) return null;
  const instant = (text: string) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(text)) return NaN;
    const ms = Date.parse(text);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === text.slice(0, 19) ? ms : NaN;
  };
  const from = instant(value.from), checked = instant(value.checkedAt);
  if (!Number.isFinite(from) || !Number.isFinite(checked) || checked < from) return null;
  // Vietnam currently observes UTC+07:00 without DST; derive the calendar day
  // only from the server timestamp, never from the browser clock or timezone.
  const vnOffset = 7 * 3_600_000, day = 86_400_000;
  const expectedFrom = Math.floor((checked + vnOffset) / day) * day - vnOffset -
    (Number.parseInt(period) - 1) * day;
  if (from !== expectedFrom || !/T17:00:00(?:\.0{1,6})?Z$/.test(value.from)) return null;
  const reservations = value.reservations;
  const wallet = value.wallet;
  if (!record(reservations) || Object.keys(reservations).length !== reservationKeys.length || !reservationKeys.every(key => count(reservations[key])) ||
      (wallet !== null && (!record(wallet) || Object.keys(wallet).length !== walletKeys.length || !walletKeys.every(key => vnd(wallet[key]))))) return null;
  return value as unknown as GoStatistics;
}
