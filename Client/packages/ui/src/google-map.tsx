"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bike, Car, Compass, ExternalLink, Layers, MapPin, Navigation, ShieldCheck } from "lucide-react";
import {
  CAPACITY_LEVEL_LEGEND,
  buildGoogleMapsDirectionsUrl,
  getLotCapacityColorMeta,
  type MapLotPoint,
} from "./google-map-utils";

export interface ParkingLotsMapProps {
  lots: MapLotPoint[];
  selectedLotId?: string | null;
  onSelectLot?: (lotId: string) => void;
  userLocation?: { lat: number; lng: number } | null;
  roleView?: "DRIVER" | "PARTNER" | "ADMIN";
  pickerMode?: boolean;
  onPickLocation?: (lat: number, lng: number) => void;
  heightClass?: string;
  title?: string;
  /** Callback tùy chọn khi người dùng bấm nút hành động trên thẻ bãi (vd: Đặt chỗ ngay) */
  primaryActionLabel?: string;
  onPrimaryAction?: (lot: MapLotPoint) => void;
}

interface GoogleMapsApiLike {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
      setCenter: (pos: { lat: number; lng: number }) => void;
      setZoom: (z: number) => void;
      fitBounds: (bounds: unknown) => void;
      addListener: (event: string, cb: (e: { latLng?: { lat: () => number; lng: () => number } }) => void) => void;
    };
    Marker: new (opts: Record<string, unknown>) => {
      setMap: (map: unknown) => void;
      addListener: (event: string, cb: () => void) => void;
    };
    InfoWindow: new (opts?: Record<string, unknown>) => {
      setContent: (html: string) => void;
      open: (map: unknown, anchor: unknown) => void;
    };
    LatLngBounds: new () => {
      extend: (pos: { lat: number; lng: number }) => void;
    };
  };
}

let googleMapsScriptPromise: Promise<GoogleMapsApiLike | null> | null = null;

function loadGoogleMapsScript(apiKey: string): Promise<GoogleMapsApiLike | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  const win = window as unknown as { google?: GoogleMapsApiLike };
  if (win.google?.maps) return Promise.resolve(win.google);
  if (!googleMapsScriptPromise) {
    googleMapsScriptPromise = new Promise((resolve) => {
      const existing = document.querySelector<HTMLScriptElement>("script[data-smartpark-gmaps='1']");
      if (existing) {
        existing.addEventListener("load", () => resolve(win.google ?? null));
        existing.addEventListener("error", () => resolve(null));
        return;
      }
      const script = document.createElement("script");
      script.dataset.smartparkGmaps = "1";
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&language=vi&region=VN`;
      script.async = true;
      script.defer = true;
      script.onload = () => resolve(win.google ?? null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return googleMapsScriptPromise;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildColoredSvgPinUrl(hexFill: string, hexBorder: string, isOwnLot?: boolean): string {
  const outerStroke = isOwnLot ? "#1d4ed8" : hexBorder;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="46" viewBox="0 0 38 46">` +
    `<path d="M19 2C10.2 2 3 9.2 3 18c0 11.2 16 26 16 26s16-14.8 16-26C35 9.2 27.8 2 19 2z" fill="${hexFill}" stroke="${outerStroke}" stroke-width="3.5"/>` +
    `<circle cx="19" cy="18" r="6.5" fill="#ffffff"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function getPinBadgeTone(lot: MapLotPoint, roleView: "DRIVER" | "PARTNER" | "ADMIN"): string {
  // 4 mức màu theo sức chứa (Xanh lá >50%, Vàng 20-50%, Cam <20%, Đỏ 0% hết chỗ)
  if (roleView === "ADMIN" && lot.status === "SUSPENDED") {
    return "bg-slate-700 text-white border-red-400 ring-2 ring-red-500/50";
  }
  if (roleView === "ADMIN" && (lot.status === "PENDING" || lot.status === "PENDING_APPROVAL")) {
    return "bg-amber-600 text-white border-amber-200 ring-2 ring-amber-400/50";
  }
  const meta = getLotCapacityColorMeta(lot.available, lot.capacity);
  if (roleView === "PARTNER" && lot.isOwnLot) {
    return `${meta.pinClass} outline outline-2 outline-offset-2 outline-action-blue`;
  }
  return meta.pinClass;
}

export function ParkingLotsMap({
  lots,
  selectedLotId,
  onSelectLot,
  userLocation,
  roleView = "DRIVER",
  pickerMode = false,
  onPickLocation,
  heightClass = "h-[300px]",
  title = "Bản đồ định vị bãi xe (Google Maps)",
  primaryActionLabel,
  onPrimaryAction,
}: ParkingLotsMapProps) {
  const apiKey = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [jsApiReady, setJsApiReady] = useState(false);
  const [jsApiFailed, setJsApiFailed] = useState(false);
  const [viewMode, setViewMode] = useState<"NETWORK" | "GMAPS">(lots.length > 1 && !pickerMode ? "NETWORK" : "GMAPS");

  const validLots = useMemo(
    () => lots.filter((l) => Number.isFinite(l.latitude) && Number.isFinite(l.longitude)),
    [lots]
  );

  const selectedLot = useMemo(() => {
    if (selectedLotId) {
      const found = validLots.find((l) => l.id === selectedLotId);
      if (found) return found;
    }
    return validLots[0] ?? null;
  }, [validLots, selectedLotId]);

  const focusCoord = useMemo(() => {
    if (selectedLot) {
      return { lat: selectedLot.latitude, lng: selectedLot.longitude };
    }
    if (userLocation) return userLocation;
    return null;
  }, [selectedLot, userLocation]);

  // Tính tọa độ % tương đối để vẽ tất cả các bãi trên bản đồ mạng lưới đa điểm khi chưa cấu hình JS API Key
  const projectedPins = useMemo(() => {
    const pts = [...validLots.map((l) => ({ lat: l.latitude, lng: l.longitude }))];
    if (userLocation) pts.push(userLocation);
    if (pts.length === 0) return { items: [] as Array<{ lot: MapLotPoint; x: number; y: number }>, userPin: null as { x: number; y: number } | null };

    let minLat = Math.min(...pts.map((p) => p.lat));
    let maxLat = Math.max(...pts.map((p) => p.lat));
    let minLng = Math.min(...pts.map((p) => p.lng));
    let maxLng = Math.max(...pts.map((p) => p.lng));

    const padLat = Math.max((maxLat - minLat) * 0.22, 0.008);
    const padLng = Math.max((maxLng - minLng) * 0.22, 0.008);
    minLat -= padLat;
    maxLat += padLat;
    minLng -= padLng;
    maxLng += padLng;

    const toXY = (lat: number, lng: number) => ({
      x: Math.min(92, Math.max(8, ((lng - minLng) / (maxLng - minLng)) * 100)),
      y: Math.min(88, Math.max(12, ((maxLat - lat) / (maxLat - minLat)) * 100)),
    });

    return {
      items: validLots.map((lot) => ({ lot, ...toXY(lot.latitude, lot.longitude) })),
      userPin: userLocation ? toXY(userLocation.lat, userLocation.lng) : null,
    };
  }, [validLots, userLocation]);

  const useJsApi = Boolean(apiKey) && !jsApiFailed;

  useEffect(() => {
    if (!useJsApi || !mapContainerRef.current || !focusCoord) return;
    let cancelled = false;

    void loadGoogleMapsScript(apiKey).then((google) => {
      if (cancelled) return;
      if (!google?.maps || !mapContainerRef.current) {
        setJsApiFailed(true);
        return;
      }
      setJsApiReady(true);
      setJsApiFailed(false);

      const map = new google.maps.Map(mapContainerRef.current, {
        center: focusCoord,
        zoom: selectedLot ? 14 : 13,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
      });

      const infoWindow = new google.maps.InfoWindow();
      const bounds = new google.maps.LatLngBounds();

      validLots.forEach((lot) => {
        const pos = { lat: lot.latitude, lng: lot.longitude };
        bounds.extend(pos);
        const capMeta = getLotCapacityColorMeta(lot.available, lot.capacity);
        const marker = new google.maps.Marker({
          position: pos,
          map,
          title: `${lot.name} (${capMeta.label}: còn ${lot.available ?? 0}/${lot.capacity ?? 0})`,
          icon: {
            url: buildColoredSvgPinUrl(capMeta.hexFill, capMeta.hexBorder, roleView === "PARTNER" && lot.isOwnLot),
          },
        });
        marker.addListener("click", () => {
          onSelectLot?.(lot.id);
          const motoInfo =
            typeof lot.motorbikeCapacity === "number"
              ? `<div>🏍️ Xe máy: <strong>còn ${lot.motorbikeAvailable ?? 0}/${lot.motorbikeCapacity}</strong></div>`
              : "";
          const carInfo =
            typeof lot.carCapacity === "number"
              ? `<div>🚗 Ô tô: <strong>còn ${lot.carAvailable ?? 0}/${lot.carCapacity}</strong></div>`
              : "";
          const roleTag =
            roleView === "PARTNER"
              ? `<div style="font-size:11px;font-weight:600;color:${lot.isOwnLot ? "#1d4ed8" : "#d97706"}">${
                  lot.isOwnLot ? "★ Bãi xe của tôi" : "Bãi lân cận / Đối thủ"
                }${typeof lot.distanceKm === "number" ? ` • cách ${lot.distanceKm} km` : ""}</div>`
              : roleView === "ADMIN"
                ? `<div style="font-size:11px;font-weight:600;color:#0f2a4a">Trạng thái: ${escapeHtml(lot.status ?? "ACTIVE")}</div>`
                : "";
          const dirUrl = buildGoogleMapsDirectionsUrl(lot.latitude, lot.longitude);
          infoWindow.setContent(
            `<div style="font-family:sans-serif;font-size:12px;line-height:1.5;max-width:240px">` +
              roleTag +
              `<div style="font-weight:700;color:#0f2a4a">${escapeHtml(lot.name)}</div>` +
              `<div style="color:#475569">${escapeHtml(lot.address)}</div>` +
              motoInfo +
              carInfo +
              `<a href="${dirUrl}" target="_blank" rel="noopener noreferrer" style="color:#1d4ed8;font-weight:600;display:inline-block;margin-top:4px">Chỉ đường Google Maps ↗</a>` +
              `</div>`
          );
          infoWindow.open(map, marker);
        });
      });

      if (userLocation) {
        bounds.extend(userLocation);
        new google.maps.Marker({
          position: userLocation,
          map,
          title: "Vị trí hiện tại của bạn",
        });
      }

      if (validLots.length > 1) {
        map.fitBounds(bounds);
      }

      if (pickerMode && onPickLocation) {
        map.addListener("click", (e) => {
          if (!e.latLng) return;
          const lat = Math.round(e.latLng.lat() * 1_000_000) / 1_000_000;
          const lng = Math.round(e.latLng.lng() * 1_000_000) / 1_000_000;
          onPickLocation(lat, lng);
        });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [apiKey, useJsApi, validLots, selectedLot, focusCoord, userLocation, roleView, pickerMode, onSelectLot, onPickLocation]);

  const embedSrc = focusCoord
    ? `https://maps.google.com/maps?q=${encodeURIComponent(
        `${focusCoord.lat},${focusCoord.lng}`
      )}&hl=vi&z=15&output=embed`
    : null;

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border-default bg-surface p-3 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-primary-navy">
          <Compass className="h-4 w-4 text-action-blue" aria-hidden="true" />
          <span>{title}</span>
          <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-medium text-text-secondary">
            {useJsApi && jsApiReady ? "Google Maps JS API" : `${validLots.length} bãi trên bản đồ`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!useJsApi && validLots.length > 1 && !pickerMode ? (
            <div className="flex rounded-lg border border-border-default bg-surface-bg p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode("NETWORK")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                  viewMode === "NETWORK" ? "bg-primary-navy text-white" : "text-text-secondary hover:text-text-main"
                }`}
              >
                <Layers className="h-3 w-3" aria-hidden="true" />
                <span>Tất cả bãi ({validLots.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("GMAPS")}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition-colors ${
                  viewMode === "GMAPS" ? "bg-primary-navy text-white" : "text-text-secondary hover:text-text-main"
                }`}
              >
                <MapPin className="h-3 w-3" aria-hidden="true" />
                <span>Google Maps chi tiết</span>
              </button>
            </div>
          ) : null}

          {focusCoord ? (
            <a
              href={buildGoogleMapsDirectionsUrl(focusCoord.lat, focusCoord.lng)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-action-blue/30 bg-action-blue/5 px-2.5 py-1 text-xs font-semibold text-action-blue hover:bg-action-blue/10"
            >
              <Navigation className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Chỉ đường</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>

      <div className={`relative w-full overflow-hidden rounded-lg border border-border-default bg-surface-bg ${heightClass}`}>
        {useJsApi ? (
          <div ref={mapContainerRef} className="h-full w-full" />
        ) : viewMode === "NETWORK" && validLots.length > 1 && !pickerMode ? (
          <div
            className="relative h-full w-full overflow-hidden bg-[#eaf2f8]"
            style={{
              backgroundImage:
                "linear-gradient(to right, rgba(15,42,74,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(15,42,74,0.06) 1px, transparent 1px)",
              backgroundSize: "32px 32px",
            }}
          >
            {/* Chú thích 4 mức màu sức chứa trực quan trên bản đồ */}
            <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 flex flex-wrap gap-2 rounded-lg bg-white/95 px-2.5 py-1.5 text-[10px] font-semibold text-text-main shadow-sm backdrop-blur-sm">
              {CAPACITY_LEVEL_LEGEND.map((item) => (
                <span key={item.level} className="inline-flex items-center gap-1">
                  <span className={`h-2.5 w-2.5 rounded-full ${item.dotClass}`} />
                  <span>{item.label}</span>
                </span>
              ))}
              {roleView === "PARTNER" ? (
                <span className="inline-flex items-center gap-1 border-l border-border-default pl-2 text-action-blue">
                  ★ Viền xanh dương: Bãi của tôi
                </span>
              ) : null}
            </div>

            {projectedPins.userPin ? (
              <div
                style={{ left: `${projectedPins.userPin.x}%`, top: `${projectedPins.userPin.y}%` }}
                className="absolute z-10 -translate-x-1/2 -translate-y-1/2"
                title="Vị trí GPS của bạn"
              >
                <span className="flex h-4 w-4 items-center justify-center rounded-full border-2 border-white bg-sky-500 shadow-md ring-4 ring-sky-400/30" />
              </div>
            ) : null}

            {projectedPins.items.map(({ lot, x, y }) => {
              const isSelected = selectedLot?.id === lot.id;
              const toneClass = getPinBadgeTone(lot, roleView);
              const capMeta = getLotCapacityColorMeta(lot.available, lot.capacity);
              return (
                <button
                  key={lot.id}
                  type="button"
                  onClick={() => onSelectLot?.(lot.id)}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 px-2.5 py-1 text-[11px] font-bold shadow-md transition-transform hover:z-30 hover:scale-105 ${toneClass} ${
                    isSelected ? "z-20 scale-110 ring-4 ring-primary-navy/40" : "z-10"
                  }`}
                >
                  <span className="flex items-center gap-1 whitespace-nowrap">
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                    {roleView === "PARTNER" && lot.isOwnLot ? <span>★</span> : null}
                    <span className="max-w-[125px] truncate">{lot.name}</span>
                    {typeof lot.capacity === "number" ? (
                      <span className="rounded bg-black/25 px-1.5 text-[10px] font-extrabold text-white">
                        {capMeta.shortLabel}
                      </span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ) : embedSrc ? (
          <iframe
            title={selectedLot ? `Bản đồ Google Maps - ${selectedLot.name}` : "Bản đồ Google Maps SmartPark"}
            src={embedSrc}
            className="h-full w-full border-0"
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-4 text-center text-xs text-text-secondary">
            <MapPin className="h-6 w-6 text-action-blue/60" aria-hidden="true" />
            <span className="font-semibold text-text-main">Chưa có tọa độ định vị</span>
            <span>Hãy chọn &ldquo;Lấy định vị hiện tại (GPS)&rdquo; hoặc nhập tọa độ / dán link Google Maps.</span>
          </div>
        )}
      </div>

      {/* Thẻ thông tin chi tiết bãi đang chọn: viền đổi màu theo 4 mức sức chứa + hiển thị rõ Xe máy & Ô tô */}
      {selectedLot ? (() => {
        const selMeta = getLotCapacityColorMeta(selectedLot.available, selectedLot.capacity);
        return (
        <div className={`flex flex-col gap-2 rounded-lg p-3 ${selMeta.cardBorderClass}`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-title text-sm font-bold text-primary-navy">{selectedLot.name}</span>
                {typeof selectedLot.capacity === "number" ? (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${selMeta.badgeClass}`}>
                    {selMeta.label} ({selMeta.availablePct}%)
                  </span>
                ) : null}
                {roleView === "PARTNER" ? (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      selectedLot.isOwnLot
                        ? "bg-action-blue/10 text-action-blue"
                        : "bg-amber-100 text-amber-800"
                    }`}
                  >
                    {selectedLot.isOwnLot ? "Bãi của tôi" : "Đối thủ lân cận"}
                  </span>
                ) : null}
                {roleView === "ADMIN" && selectedLot.status ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-primary-navy">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    {selectedLot.status}
                  </span>
                ) : null}
                {typeof selectedLot.distanceKm === "number" ? (
                  <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                    Cách {selectedLot.distanceKm} km
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-text-secondary">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-action-blue" aria-hidden="true" />
                <span>{selectedLot.address}</span>
              </p>
            </div>
            <span className="font-mono text-[11px] text-text-secondary">
              {selectedLot.latitude.toFixed(6)}, {selectedLot.longitude.toFixed(6)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-surface px-2.5 py-1 font-semibold text-text-main">
                <Bike className="h-3.5 w-3.5 text-action-blue" aria-hidden="true" />
                <span>
                  Xe máy:{" "}
                  <strong className="text-emerald-700">
                    còn {selectedLot.motorbikeAvailable ?? 0}/{selectedLot.motorbikeCapacity ?? 0}
                  </strong>
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border-default bg-surface px-2.5 py-1 font-semibold text-text-main">
                <Car className="h-3.5 w-3.5 text-primary-navy" aria-hidden="true" />
                <span>
                  Ô tô:{" "}
                  <strong className="text-emerald-700">
                    còn {selectedLot.carAvailable ?? 0}/{selectedLot.carCapacity ?? 0}
                  </strong>
                </span>
              </span>
            </div>

            <div className="flex items-center gap-2">
              {!useJsApi && viewMode === "NETWORK" ? (
                <button
                  type="button"
                  onClick={() => setViewMode("GMAPS")}
                  className="rounded-md border border-border-strong bg-surface px-2.5 py-1 text-xs font-semibold text-primary-navy hover:bg-surface-subtle"
                >
                  Xem trên Google Maps
                </button>
              ) : null}
              {primaryActionLabel && onPrimaryAction ? (
                <button
                  type="button"
                  onClick={() => onPrimaryAction(selectedLot)}
                  className="rounded-md bg-action-blue px-3 py-1.5 text-xs font-semibold text-white hover:bg-action-blue/90"
                >
                  {primaryActionLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
        );
      })() : null}
    </div>
  );
}
