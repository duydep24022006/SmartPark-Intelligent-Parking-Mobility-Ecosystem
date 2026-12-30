export interface MapLotPoint {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  available?: number;
  capacity?: number;
  motorbikeCapacity?: number;
  motorbikeAvailable?: number;
  carCapacity?: number;
  carAvailable?: number;
  lotType?: string;
  status?: string;
  /** Dành cho Partner: phân biệt bãi của tôi vs bãi đối thủ cạnh tranh xung quanh */
  isOwnLot?: boolean;
  /** Khoảng cách (km) so với GPS người dùng hoặc so với bãi của tôi */
  distanceKm?: number | null;
}

export type LotLocationSource = "GPS" | "COORDINATE" | "GOOGLE_MAPS";

export type CapacityColorLevel = "PLENTY" | "MODERATE" | "LOW" | "FULL";

export interface CapacityColorMeta {
  level: CapacityColorLevel;
  label: string;
  shortLabel: string;
  availablePct: number;
  hexFill: string;
  hexBorder: string;
  dotClass: string;
  pinClass: string;
  cardBorderClass: string;
  badgeClass: string;
  barClass: string;
}

export const CAPACITY_LEVEL_LEGEND: Array<{
  level: CapacityColorLevel;
  label: string;
  dotClass: string;
}> = [
  { level: "PLENTY", label: "Thoáng (>50%)", dotClass: "bg-emerald-500 ring-2 ring-emerald-200" },
  { level: "MODERATE", label: "Vừa (20–50%)", dotClass: "bg-yellow-500 ring-2 ring-yellow-200" },
  { level: "LOW", label: "Sắp đầy (<20%)", dotClass: "bg-orange-500 ring-2 ring-orange-200" },
  { level: "FULL", label: "Hết chỗ (0%)", dotClass: "bg-red-600 ring-2 ring-red-200" },
];

/**
 * 4 mức màu trực quan theo tỷ lệ sức chứa còn trống:
 * - FULL (0 chỗ): Đỏ đậm + viền đỏ nổi bật
 * - LOW (<20% còn trống): Cam + viền cam
 * - MODERATE (20%–50% còn trống): Vàng + viền vàng
 * - PLENTY (>50% còn trống): Xanh lá + viền xanh lá
 */
export function getLotCapacityColorMeta(available?: number, capacity?: number): CapacityColorMeta {
  const cap = typeof capacity === "number" && capacity > 0 ? capacity : 0;
  const avail = typeof available === "number" && available > 0 ? available : 0;
  const pct = cap > 0 ? Math.round((avail / cap) * 100) : 0;

  if (cap === 0 || avail <= 0) {
    return {
      level: "FULL",
      label: "Hết chỗ",
      shortLabel: "Hết",
      availablePct: 0,
      hexFill: "#dc2626",
      hexBorder: "#991b1b",
      dotClass: "bg-red-600",
      pinClass: "bg-red-600 text-white border-red-200 ring-2 ring-red-500/50",
      cardBorderClass: "border-2 border-red-500 bg-red-50/30",
      badgeClass: "bg-red-100 text-red-800 border border-red-300",
      barClass: "bg-red-600",
    };
  }
  if (pct < 20) {
    return {
      level: "LOW",
      label: "Sắp đầy",
      shortLabel: `${avail}`,
      availablePct: pct,
      hexFill: "#ea580c",
      hexBorder: "#9a3412",
      dotClass: "bg-orange-500",
      pinClass: "bg-orange-500 text-white border-orange-200 ring-2 ring-orange-400/40",
      cardBorderClass: "border-2 border-orange-400 bg-orange-50/20",
      badgeClass: "bg-orange-100 text-orange-800 border border-orange-300",
      barClass: "bg-orange-500",
    };
  }
  if (pct <= 50) {
    return {
      level: "MODERATE",
      label: "Còn vừa",
      shortLabel: `${avail}`,
      availablePct: pct,
      hexFill: "#ca8a04",
      hexBorder: "#854d0e",
      dotClass: "bg-yellow-500",
      pinClass: "bg-yellow-500 text-slate-950 border-yellow-200 ring-2 ring-yellow-400/40",
      cardBorderClass: "border-2 border-yellow-400 bg-yellow-50/20",
      badgeClass: "bg-yellow-100 text-yellow-900 border border-yellow-300",
      barClass: "bg-yellow-500",
    };
  }
  return {
    level: "PLENTY",
    label: "Rất thoáng",
    shortLabel: `${avail}`,
    availablePct: pct,
    hexFill: "#16a34a",
    hexBorder: "#166534",
    dotClass: "bg-emerald-500",
    pinClass: "bg-emerald-600 text-white border-emerald-200 ring-2 ring-emerald-400/40",
    cardBorderClass: "border-2 border-emerald-500/70 bg-surface",
    badgeClass: "bg-emerald-100 text-emerald-800 border border-emerald-300",
    barClass: "bg-emerald-500",
  };
}

export function buildGoogleMapsDirectionsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function buildGoogleMapsPlaceUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}

export function computeDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function formatCoordinateAddress(lat: number, lng: number): string {
  return `Tọa độ Google Maps (${lat.toFixed(6)}, ${lng.toFixed(6)})`;
}

export function validCoordinates(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

export function hasCoordinates<T extends { latitude?: number | null; longitude?: number | null }>(
  lot: T
): lot is T & { latitude: number; longitude: number } {
  return typeof lot.latitude === "number" && typeof lot.longitude === "number" &&
    validCoordinates(lot.latitude, lot.longitude);
}

function parsePair(value: string) {
  const match = value.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  return validCoordinates(lat, lng) ? { lat, lng } : null;
}

// @ and ll describe the camera, never a confirmed destination.
export function parseGoogleMapsCoordinateInput(raw: string): { lat: number; lng: number } | null {
  try {
    const text = raw.trim();
    if (!/^https?:\/\//i.test(text)) return parsePair(decodeURIComponent(text));
    const url = new URL(text);
    if (!/^(?:(?:www|maps)\.)?google\.(?:com|com\.vn|vn)$/i.test(url.hostname)) return null;
    if (!url.hostname.startsWith("maps.") && !/^\/maps(?:\/|$)/.test(url.pathname)) return null;

    const params = url.searchParams;
    if (url.pathname.startsWith("/maps/dir/") && !params.has("destination")) return null;
    const candidates = ["destination", "query", "q"].flatMap((key) => params.getAll(key));
    const data = [decodeURIComponent(url.pathname), ...params.getAll("data")].join("/");
    for (const match of data.matchAll(/!3d([^!/]*)!4d([^!/]*)/g)) {
      candidates.push(match[1] + "," + match[2]);
    }
    const point = parsePair(candidates[0] ?? "");
    if (!point) return null;
    return candidates.every((value) => {
      const other = parsePair(value);
      return other?.lat === point.lat && other.lng === point.lng;
    }) ? point : null;
  } catch {
    return null;
  }
}

/**
 * Dịch ngược tọa độ sang địa chỉ bằng Google Maps Geocoding API (nếu có API key),
 * ngược lại trả về chuỗi địa chỉ chuẩn theo tọa độ Google Maps.
 */
export async function resolveGoogleMapsAddress(lat: number, lng: number): Promise<string> {
  const apiKey = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
  if (apiKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${encodeURIComponent(
        `${lat},${lng}`
      )}&language=vi&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as {
          status?: string;
          results?: Array<{ formatted_address?: string }>;
        };
        const formatted = data.results?.[0]?.formatted_address?.trim();
        if (data.status === "OK" && formatted) {
          return formatted;
        }
      }
    } catch {
      // Fallback sang địa chỉ tọa độ Google Maps
    }
  }
  return formatCoordinateAddress(lat, lng);
}
