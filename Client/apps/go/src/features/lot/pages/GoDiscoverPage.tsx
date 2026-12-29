"use client";

// SRS Traceability: U05-U07 (Discover Nearby Parking Lots on Google Maps by Vehicle Capacity & GPS)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Bike, Car, LocateFixed, MapPin, Navigation, Search } from "lucide-react";
import {
  CAPACITY_LEVEL_LEGEND,
  buildGoogleMapsDirectionsUrl,
  computeDistanceKm,
  getLotCapacityColorMeta,
  type MapLotPoint,
} from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

const LOT_TYPE_VI: Record<string, string> = {
  ALL: "Tất cả",
  COMMERCIAL: "Thương mại",
  MINI_APARTMENT: "Chung cư mini",
  RESIDENTIAL: "Khu cư dân",
  OFFICE: "Văn phòng",
  PUBLIC: "Công cộng",
  HOUSEHOLD: "Hộ gia đình",
};

const FILTER_TYPES = ["ALL", "COMMERCIAL", "OFFICE", "RESIDENTIAL", "PUBLIC", "MINI_APARTMENT", "HOUSEHOLD"] as const;

export default function GoDiscoverPage() {
  const router = useRouter();
  const { publicLots } = useGo();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  function handleLocateMe() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsNotice("Trình duyệt không hỗ trợ định vị GPS.");
      return;
    }
    setGpsNotice("Đang lấy vị trí GPS của bạn...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          lat: Math.round(pos.coords.latitude * 1_000_000) / 1_000_000,
          lng: Math.round(pos.coords.longitude * 1_000_000) / 1_000_000,
        });
        setGpsNotice("Đã định vị GPS và sắp xếp bãi xe gần bạn nhất.");
      },
      () => {
        setGpsNotice("Chưa cấp quyền vị trí — hiển thị danh sách bãi theo thứ tự mặc định.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = publicLots
      .filter((l) => {
        const matchType = typeFilter === "ALL" || l.lotType === typeFilter;
        const matchQuery =
          !q ||
          l.name.toLowerCase().includes(q) ||
          l.address.toLowerCase().includes(q) ||
          (LOT_TYPE_VI[l.lotType] ?? l.lotType).toLowerCase().includes(q);
        return matchType && matchQuery;
      })
      .filter((l) => typeof l.latitude === "number" && typeof l.longitude === "number")
      .map((l) => {
        const lat = l.latitude as number;
        const lng = l.longitude as number;
        const distanceKm = userLocation ? computeDistanceKm(userLocation.lat, userLocation.lng, lat, lng) : null;
        return { ...l, latitude: lat, longitude: lng, distanceKm };
      });

    if (userLocation) {
      list.sort((a, b) => (a.distanceKm ?? 9999) - (b.distanceKm ?? 9999));
    }
    return list;
  }, [publicLots, typeFilter, query, userLocation]);

  const mapPoints: MapLotPoint[] = useMemo(
    () =>
      filtered.map((l) => ({
        id: l.id,
        name: l.name,
        address: l.address,
        latitude: l.latitude,
        longitude: l.longitude,
        available: l.available,
        capacity: l.capacity,
        motorbikeCapacity: l.motorbikeCapacity ?? 0,
        motorbikeAvailable: l.motorbikeAvailable ?? 0,
        carCapacity: l.carCapacity ?? 0,
        carAvailable: l.carAvailable ?? 0,
        lotType: LOT_TYPE_VI[l.lotType] ?? l.lotType,
        status: l.status,
        distanceKm: l.distanceKm,
      })),
    [filtered]
  );

  return (
    <GoShell headerTitle="Tìm bãi gửi xe" headerSubtitle="Bản đồ Google Maps & sức chứa còn trống thực tế">
      <div className="flex gap-2">
        <label className="relative flex flex-1 items-center">
          <span className="sr-only">Tìm bãi xe theo tên hoặc khu vực</span>
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-secondary" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm bãi xe theo tên, địa chỉ..."
            className="min-h-[46px] w-full rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-body-sm"
          />
        </label>
        <button
          type="button"
          onClick={handleLocateMe}
          title="Định vị gần tôi (GPS)"
          className="inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-action-blue/40 bg-action-blue/10 px-3 text-xs font-semibold text-action-blue hover:bg-action-blue/15"
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          <span>Gần tôi</span>
        </button>
      </div>

      {gpsNotice ? <p className="text-[11px] font-medium text-action-blue">{gpsNotice}</p> : null}

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTER_TYPES.map((code) => (
          <button
            key={code}
            type="button"
            onClick={() => setTypeFilter(code)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
              typeFilter === code
                ? "bg-primary-navy text-white"
                : "border border-border-default bg-surface text-text-secondary"
            }`}
          >
            {LOT_TYPE_VI[code]}
          </button>
        ))}
      </div>

      {mapPoints.length > 0 ? (
        <ParkingLotsMap
          lots={mapPoints}
          selectedLotId={selectedLotId}
          onSelectLot={(id) => setSelectedLotId(id)}
          userLocation={userLocation}
          roleView="DRIVER"
          heightClass="h-[260px]"
          title="Bản đồ bãi xe (Ấn vào bãi để xem chỗ trống Xe máy / Ô tô)"
          primaryActionLabel="Đặt chỗ giữ suất"
          onPrimaryAction={(lot) => router.push(`/booking?lotId=${lot.id}`)}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-default bg-surface px-3 py-2 text-[11px] font-medium text-text-secondary">
        <span className="font-semibold text-primary-navy">Mức sức chứa:</span>
        {CAPACITY_LEVEL_LEGEND.map((item) => (
          <span key={item.level} className="inline-flex items-center gap-1">
            <span className={`h-2.5 w-2.5 rounded-full ${item.dotClass}`} />
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {filtered.length === 0 ? (
          <p className="rounded-xl border border-border-default bg-surface p-5 text-center text-sm text-text-secondary">
            {publicLots.length === 0
              ? "Đang tải danh sách bãi xe..."
              : "Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại."}
          </p>
        ) : null}
        {filtered.map((lot) => {
          const usedPct = lot.capacity > 0 ? Math.min(100, Math.round(((lot.present + lot.held) / lot.capacity) * 100)) : 0;
          const capMeta = getLotCapacityColorMeta(lot.available, lot.capacity);
          const isSelected = selectedLotId === lot.id;
          return (
            <article
              key={lot.id}
              onClick={() => setSelectedLotId(lot.id)}
              className={`flex cursor-pointer flex-col gap-3 rounded-xl p-4 transition-all ${capMeta.cardBorderClass} ${
                isSelected ? "ring-2 ring-action-blue/40" : ""
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-title text-card-title text-text-main">{lot.name}</h2>
                  <p className="flex items-center gap-1 text-body-sm text-text-secondary">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-action-blue" aria-hidden="true" />
                    <span>
                      {lot.address} • {LOT_TYPE_VI[lot.lotType] ?? lot.lotType}
                      {typeof lot.distanceKm === "number" ? ` • Cách ${lot.distanceKm} km` : ""}
                    </span>
                  </p>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${capMeta.badgeClass}`}>
                  {capMeta.label} • {lot.available}/{lot.capacity}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-1.5 rounded-lg bg-surface-bg px-2.5 py-1.5 font-medium text-text-main">
                  <Bike className="h-3.5 w-3.5 text-action-blue" aria-hidden="true" />
                  <span>
                    Xe máy: <strong>{lot.motorbikeAvailable ?? 0}/{lot.motorbikeCapacity ?? 0}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 rounded-lg bg-surface-bg px-2.5 py-1.5 font-medium text-text-main">
                  <Car className="h-3.5 w-3.5 text-primary-navy" aria-hidden="true" />
                  <span>
                    Ô tô: <strong>{lot.carAvailable ?? 0}/{lot.carCapacity ?? 0}</strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                  <div
                    className={`h-full rounded-full ${capMeta.barClass}`}
                    style={{ width: `${usedPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-text-secondary">
                  <span>Đang gửi: {lot.present} xe</span>
                  <span>Đang giữ suất: {lot.held} chỗ</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={buildGoogleMapsDirectionsUrl(lot.latitude, lot.longitude)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-action-blue/40 bg-action-blue/5 font-label text-xs font-semibold text-action-blue"
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chỉ đường</span>
                </a>
                <Link
                  href={`/booking?lotId=${lot.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="flex min-h-[42px] items-center justify-center rounded-lg bg-action-blue font-label text-xs font-semibold text-on-action-blue"
                >
                  Đặt chỗ giữ suất
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </GoShell>
  );
}
