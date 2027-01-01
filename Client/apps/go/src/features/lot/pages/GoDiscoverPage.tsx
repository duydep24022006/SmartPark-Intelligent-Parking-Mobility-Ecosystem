"use client";

// SRS Traceability: U05-U07 (Discover Nearby Parking Lots on Google Maps by Vehicle Capacity & GPS)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bike, Car, LocateFixed, MapPin, Navigation, Search } from "lucide-react";
import {
  CAPACITY_LEVEL_LEGEND,
  buildGoogleMapsDirectionsUrl,
  hasCoordinates,
  computeDistanceKm,
  getLotCapacityColorMeta,
  type MapLotPoint,
} from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { ArrivalHistoryPanel } from "../components/ArrivalHistoryPanel";
import { useGo } from "@/providers/GoContext";
import { FILTER_TYPES, LOT_TYPE_VI, normalizeLotSearch, spaces, vehicles, type Vehicle, type SortOrder } from "../discovery";

const DISCOVERY_PAGE_SIZE = 24;

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

export default function GoDiscoverPage() {
  const router = useRouter();
  const { publicLots, publicLotsStatus, publicLotsError, reloadPublicLots } = useGo();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const [vehicle, setVehicle] = useState<Vehicle>("all");
  const [order, setOrder] = useState<SortOrder>("default");
  const [locating, setLocating] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(DISCOVERY_PAGE_SIZE);
  const revealFocusLotId = useRef<string | null>(null);
  const selectingMapByKeyboard = useRef(false);
  const mapFocusLotId = useRef<string | null>(null);

  // Only keyboard activation moves focus to the corresponding accessible list button.
  const handleMapSelect = useCallback((lotId: string) => {
    if (selectingMapByKeyboard.current) {
      const existing = document.getElementById(`discover-lot-${lotId}`);
      if (existing) existing.focus();
      else mapFocusLotId.current = lotId;
    }
    setSelectedLotId(lotId);
  }, []);

  useEffect(() => {
    if (mapFocusLotId.current !== null) {
      if (mapFocusLotId.current === selectedLotId) {
        document.getElementById(`discover-lot-${selectedLotId}`)?.focus();
      }
      mapFocusLotId.current = null;
    }
  }, [selectedLotId]);

  useEffect(() => {
    if (revealFocusLotId.current !== null) {
      document.getElementById(`discover-lot-${revealFocusLotId.current}`)?.focus();
      revealFocusLotId.current = null;
    }
  }, [visibleLimit]);

  function handleLocateMe() {
    setUserLocation(null);
    if (order === "nearest") {
      setOrder("default");
      setVisibleLimit(DISCOVERY_PAGE_SIZE);
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsNotice("Trình duyệt không hỗ trợ định vị GPS.");
      return;
    }
    setLocating(true);
    setGpsNotice("Đang lấy vị trí GPS của bạn...");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setOrder("nearest");
        setVisibleLimit(DISCOVERY_PAGE_SIZE);
        setUserLocation({
          lat: Math.round(pos.coords.latitude * 1_000_000) / 1_000_000,
          lng: Math.round(pos.coords.longitude * 1_000_000) / 1_000_000,
        });
        setGpsNotice("Khoảng cách tính theo đường thẳng từ vị trí GPS.");
      },
      () => {
        setLocating(false);
        setGpsNotice("Không lấy được vị trí. Bạn vẫn có thể tìm bãi hoặc thử lại.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  const filtered = useMemo(() => {
    const q = normalizeLotSearch(query.trim());
    const list = publicLots
      .filter((l) => {
        const matchType = typeFilter === "ALL" || l.lotType === typeFilter;
        const matchQuery =
          !q ||
          normalizeLotSearch(l.name).includes(q) ||
          normalizeLotSearch(l.address).includes(q) ||
          normalizeLotSearch(LOT_TYPE_VI[l.lotType] ?? l.lotType).includes(q);
        return matchType && matchQuery && (vehicle === "all" || spaces(l, vehicle) > 0);
      })
      .map((l) => ({
        ...l,
        distanceKm: userLocation && hasCoordinates(l)
          ? computeDistanceKm(userLocation.lat, userLocation.lng, l.latitude, l.longitude)
          : null,
      }));

    if (order === "spaces") {
      list.sort((a, b) => spaces(b, vehicle) - spaces(a, vehicle));
    } else if (order === "nearest" && userLocation) {
      list.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    }
    return list;
  }, [publicLots, typeFilter, query, userLocation, vehicle, order]);

  if (selectedLotId !== null && (publicLotsStatus !== "ready" ||
      !filtered.some((lot) => lot.id === selectedLotId))) {
    setSelectedLotId(null);
  }

  // Keep the complete filtered dataset for all map markers and search/sort.
  // Render just the leading window and, if selected from a distant marker,
  // its single additional card rather than expanding hundreds of cards.
  const visibleLots = useMemo(() => {
    const leading = filtered.slice(0, visibleLimit);
    if (selectedLotId === null) return leading;
    const selectedIndex = filtered.findIndex((lot) => lot.id === selectedLotId);
    const selected = filtered[selectedIndex];
    return selectedIndex >= visibleLimit && selected ? [...leading, selected] : leading;
  }, [filtered, selectedLotId, visibleLimit]);
  const selectedOutsideWindow = visibleLots.length > Math.min(visibleLimit, filtered.length);

  const mapPoints: MapLotPoint[] = useMemo(
    () =>
      filtered.filter(hasCoordinates).map((l) => ({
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
    <GoShell headerTitle="Tìm bãi gửi xe" headerSubtitle="Bản đồ & sức chứa còn trống thực tế">
      <div className="flex gap-2">
        <label className="relative flex min-w-0 flex-1 items-center">
          <span className="sr-only">Tìm bãi xe theo tên hoặc khu vực</span>
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-secondary" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSelectedLotId(null); setVisibleLimit(DISCOVERY_PAGE_SIZE); }}
            placeholder="Tìm bãi xe theo tên, địa chỉ..."
            className="min-h-[46px] w-full rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-body-sm"
          />
        </label>
        <button
          type="button"
          disabled={locating}
          onClick={handleLocateMe}
          title="Định vị gần tôi (GPS)"
          className="inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border border-action-blue/40 bg-action-blue/10 px-3 text-xs font-semibold text-action-blue hover:bg-action-blue/15"
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          <span>Gần tôi</span>
        </button>
      </div>

      {gpsNotice ? <p role="status" className="text-[0.6875rem] font-medium text-action-blue">{gpsNotice}</p> : null}

      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label="Chỗ trống theo xe"
          className="min-h-11 min-w-0 rounded-xl border border-border-strong bg-surface px-2 text-xs"
          value={vehicle}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "all" || value === "motorbike" || value === "car") {
              setVehicle(value);
              setVisibleLimit(DISCOVERY_PAGE_SIZE);
            }
          }}
        >
          {Object.entries(vehicles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select
          aria-label="Sắp xếp bãi xe"
          className="min-h-11 min-w-0 rounded-xl border border-border-strong bg-surface px-2 text-xs"
          value={order}
          disabled={locating}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "default" || value === "spaces" || (value === "nearest" && userLocation)) {
              setOrder(value);
              setVisibleLimit(DISCOVERY_PAGE_SIZE);
            }
          }}
        >
          <option value="default">Mặc định</option>
          <option value="spaces">Nhiều chỗ nhất</option>
          {userLocation && <option value="nearest">Gần nhất</option>}
        </select>
      </div>

      <div role="group" aria-label="Loại bãi xe" className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTER_TYPES.map((code) => (
          <button
            key={code}
            aria-pressed={typeFilter === code}
            type="button"
            onClick={() => { setTypeFilter(code); setSelectedLotId(null); setVisibleLimit(DISCOVERY_PAGE_SIZE); }}
            className={`min-h-11 shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
              typeFilter === code
                ? "bg-primary-navy text-white"
                : "border border-border-default bg-surface text-text-secondary"
            }`}
          >
            {LOT_TYPE_VI[code]}
          </button>
        ))}
      </div>

      {publicLotsStatus === "ready" && mapPoints.length > 0 ? (
        <div
          className="min-w-0 [overflow-wrap:anywhere]"
          onKeyDownCapture={(event) => {
            const marker = event.target;
            // The fallback map exposes focusable markers; bridge Enter/Space to its existing selection event.
            if (!(marker instanceof HTMLElement) || !marker.classList.contains("parking-point") ||
                (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            event.stopPropagation();
            selectingMapByKeyboard.current = true;
            try { marker.click(); }
            finally { selectingMapByKeyboard.current = false; }
          }}
        >
          <ParkingLotsMap
            lots={mapPoints}
            selectedLotId={selectedLotId}
            onSelectLot={handleMapSelect}
            userLocation={userLocation}
            roleView="DRIVER"
            heightClass="h-[260px]"
            title="Bản đồ bãi xe (Ấn vào bãi để xem chỗ trống Xe máy / Ô tô)"
            primaryActionLabel="Đặt chỗ giữ suất"
            onPrimaryAction={(lot) => router.push(`/booking?lotId=${lot.id}`)}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-default bg-surface px-3 py-2 text-[0.6875rem] font-medium text-text-secondary">
        <span className="font-semibold text-primary-navy">Mức sức chứa:</span>
        {CAPACITY_LEVEL_LEGEND.map((item) => (
          <span key={item.level} className="inline-flex items-center gap-1">
            <span className={`h-2.5 w-2.5 rounded-full ${item.dotClass}`} />
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {publicLotsStatus === "loading" ? (
          <p
            role="status"
            className="rounded-xl border border-border-default bg-surface p-5 text-center text-sm text-text-secondary"
          >
            Đang tải danh sách bãi xe...
          </p>
        ) : publicLotsStatus === "error" ? (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-xl border border-error/30 bg-error-bg/40 p-5 text-center"
          >
            <p className="text-sm font-medium text-error">
              {publicLotsError ?? "Không thể tải danh sách bãi xe lúc này. Vui lòng thử lại."}
            </p>
            <button
              type="button"
              onClick={() => { setVisibleLimit(DISCOVERY_PAGE_SIZE); void reloadPublicLots(); }}
              className="min-h-[44px] rounded-lg bg-action-blue px-4 py-2 font-label text-xs font-semibold text-on-action-blue hover:bg-action-blue-hover"
            >
              Thử lại
            </button>
          </div>
        ) : publicLots.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border-default bg-surface p-5 text-center">
            <p className="text-sm text-text-secondary">
              Hiện chưa có bãi xe nào đang hoạt động.
            </p>
            <button
              type="button"
              onClick={() => { setVisibleLimit(DISCOVERY_PAGE_SIZE); void reloadPublicLots(); }}
              className="min-h-[44px] rounded-lg border border-border-strong bg-surface-bg px-4 py-2 font-label text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
            >
              Tải lại danh sách
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-border-default bg-surface p-5 text-center">
            <p className="text-sm text-text-secondary">
              Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setTypeFilter("ALL");
                setVehicle("all");
                setSelectedLotId(null);
                setVisibleLimit(DISCOVERY_PAGE_SIZE);
              }}
              className="min-h-[44px] rounded-lg border border-border-strong bg-surface-bg px-4 py-2 font-label text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
            >
              Xóa bộ lọc
            </button>
          </div>
        ) : null}
        {publicLotsStatus === "ready" && filtered.length > 0 ? (
          <p role="status" className="text-xs font-medium text-text-secondary">
            Hiển thị {visibleLots.length}/{filtered.length} bãi xe
            {selectedOutsideWindow ? " (gồm bãi đang chọn ngoài danh sách đầu)" : ""}
          </p>
        ) : null}
        {publicLotsStatus === "ready" ? visibleLots.map((lot) => {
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
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <h2 className="font-title text-card-title text-text-main">
                    <button
                      type="button"
                      id={`discover-lot-${lot.id}`}
                      className="min-h-11 min-w-11 text-left"
                      aria-pressed={isSelected}
                      onClick={(event) => {
                        event.stopPropagation();
                        setSelectedLotId(lot.id);
                      }}
                    >
                      {lot.name}
                    </button>
                  </h2>
                  <p className="flex items-center gap-1 text-body-sm text-text-secondary">
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-action-blue" aria-hidden="true" />
                    <span className="min-w-0">
                      {lot.address} • {LOT_TYPE_VI[lot.lotType] ?? lot.lotType}
                      {typeof lot.distanceKm === "number" ? ` • ${lot.distanceKm} km theo đường thẳng` : ""}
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
                <div className="flex justify-between text-[0.6875rem] text-text-secondary">
                  <span>Đang gửi: {lot.present} xe</span>
                  <span>Đang giữ suất: {lot.held} chỗ</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {hasCoordinates(lot) ? <a
                  href={buildGoogleMapsDirectionsUrl(lot.latitude, lot.longitude)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-action-blue/40 bg-action-blue/5 font-label text-xs font-semibold text-action-blue"
                >
                  <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chỉ đường</span>
                </a> : <span className="text-xs">Chưa có tọa độ hợp lệ</span>}
                <Link
                  href={`/booking?lotId=${lot.id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="flex min-h-[44px] items-center justify-center rounded-lg bg-action-blue font-label text-xs font-semibold text-on-action-blue"
                >
                  Đặt chỗ giữ suất
                </Link>
              </div>
              {isSelected && lot.lotType === "PUBLIC" ? <ArrivalHistoryPanel key={lot.id} lotId={lot.id} /> : null}
            </article>
          );
        }) : null}
        {publicLotsStatus === "ready" && visibleLimit < filtered.length ? (
          <button
            type="button"
            onClick={() => {
              const nextLot = filtered[visibleLimit];
              if (!nextLot) return;
              revealFocusLotId.current = nextLot.id;
              setVisibleLimit((limit) => limit + DISCOVERY_PAGE_SIZE);
            }}
            className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-4 py-2 font-label text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
          >
            Xem thêm bãi xe
          </button>
        ) : null}
      </div>
    </GoShell>
  );
}
