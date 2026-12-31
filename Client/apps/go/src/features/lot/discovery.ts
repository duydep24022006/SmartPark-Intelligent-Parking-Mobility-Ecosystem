export const LOT_TYPE_VI: Record<string, string> = {
  ALL: "Tất cả",
  COMMERCIAL: "Thương mại",
  MINI_APARTMENT: "Chung cư mini",
  RESIDENTIAL: "Khu cư dân",
  OFFICE: "Văn phòng",
  PUBLIC: "Công cộng",
  HOUSEHOLD: "Hộ gia đình",
};

export const FILTER_TYPES = ["ALL", "COMMERCIAL", "OFFICE", "RESIDENTIAL", "PUBLIC", "MINI_APARTMENT", "HOUSEHOLD"] as const;

export const vehicles = {
  all: "Tất cả bãi",
  motorbike: "Còn chỗ xe máy",
  car: "Còn chỗ ô tô",
};

export type Vehicle = keyof typeof vehicles;
export type SortOrder = "default" | "spaces" | "nearest";

export function spaces(lot: {
  available: number;
  carAvailable?: number | null;
  motorbikeAvailable?: number | null;
}, vehicle: Vehicle) {
  if (vehicle === "car") return lot.carAvailable ?? 0;
  if (vehicle === "motorbike") return lot.motorbikeAvailable ?? 0;
  return lot.available;
}

// Match Vietnamese accented and unaccented names, addresses and lot type labels.
export function normalizeLotSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/đ/g, "d");
}
