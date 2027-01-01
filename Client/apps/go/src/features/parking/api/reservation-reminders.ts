export interface ReservationReminderSummary {
  checkedAt: string;
  dueCount: number;
  earliestHoldUntil: string | null;
}

// The service truncates the authoritative clock to PostgreSQL microseconds.
function epochMicros(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value);
  if (!parts) return null;
  const whole = Date.parse(parts[1] + "Z");
  if (!Number.isFinite(whole) || new Date(whole).toISOString().slice(0, 19) !== parts[1]) return null;
  const micros = whole * 1000 + Number((parts[2] ?? "").padEnd(6, "0"));
  return Number.isSafeInteger(micros) ? micros : null;
}

export function readReservationReminderSummary(value: unknown): ReservationReminderSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 3) return null;
  const { checkedAt, dueCount, earliestHoldUntil } = value as Record<string, unknown>;
  const checked = epochMicros(checkedAt);
  if (typeof checkedAt !== "string" || checked === null ||
      typeof dueCount !== "number" || !Number.isSafeInteger(dueCount) || dueCount < 0) return null;
  if (dueCount === 0) return earliestHoldUntil === null ? { checkedAt, dueCount, earliestHoldUntil } : null;
  const earliest = epochMicros(earliestHoldUntil);
  if (typeof earliestHoldUntil !== "string" || earliest === null ||
      earliest <= checked || earliest - checked > 600_000_000) return null;
  return { checkedAt, dueCount, earliestHoldUntil };
}
