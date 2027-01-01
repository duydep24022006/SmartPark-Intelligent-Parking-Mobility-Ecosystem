export const walkInEntryUiEnabled = process.env.NEXT_PUBLIC_SMARTPARK_WALK_IN_ENTRY_ENABLED === "true";
export interface WalkInQrResult {
  qrToken: string;
  lotId: string;
  issuedAt: string;
  expiresAt: string;
}
export function isWalkInQrResult(value: unknown, lotId: string): value is WalkInQrResult {
  if(!value || typeof value!=="object" || Array.isArray(value))return false;
  const v=value as Record<string,unknown>;
  if(Object.keys(v).length!==4 || v.lotId!==lotId || typeof v.qrToken!=="string" ||
    !/^SP-WALK-IN-ENTRY-[A-Za-z0-9_-]{43}$/.test(v.qrToken) || typeof v.issuedAt!=="string" ||
    typeof v.expiresAt!=="string")return false;
  const issued=Date.parse(v.issuedAt),expires=Date.parse(v.expiresAt);
  return Number.isFinite(issued)&&Number.isFinite(expires)&&expires>issued&&expires-issued<=60000;
}
