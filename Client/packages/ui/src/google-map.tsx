"use client";

import { StreetMap } from "./street-map";
import { useEffect, useMemo, useRef, useState } from "react";
import { Bike, Car, Compass, ExternalLink, MapPin, Navigation, ShieldCheck } from "lucide-react";
import {
  hasCoordinates,
  validCoordinates,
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

export function ParkingLotsMap({
  lots,
  selectedLotId,
  onSelectLot,
  userLocation,
  roleView = "DRIVER",
  pickerMode = false,
  onPickLocation,
  heightClass = "h-[300px]",
  title = "Bản đồ định vị bãi xe",
  primaryActionLabel,
  onPrimaryAction,
}: ParkingLotsMapProps) {
  const apiKey = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? "").trim();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const [jsApiReady, setJsApiReady] = useState(false);
  const [jsApiFailed, setJsApiFailed] = useState(false);
  const validLots = useMemo(() => lots.filter(hasCoordinates), [lots]);
  const selectedLot = validLots.find((lot) => lot.id === selectedLotId);
  const focusCoord = useMemo(() => {
    const center = selectedLot ?? validLots[0];
    if (center) return { lat: center.latitude, lng: center.longitude };
    return userLocation ?? (pickerMode ? { lat: 0, lng: 0 } : null);
  }, [selectedLot, validLots, userLocation, pickerMode]);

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
        zoom: validLots.length || userLocation ? 14 : 2,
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
          {selectedLot ? (
            <a
              href={buildGoogleMapsDirectionsUrl(selectedLot.latitude, selectedLot.longitude)}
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

      <div className={`relative isolate w-full overflow-hidden rounded-lg border border-border-default bg-surface-bg ${heightClass}`}>
        {useJsApi ? (
          <div ref={mapContainerRef} className="h-full w-full" />
        ) : (
          <StreetMap lots={validLots} selectedLotId={selectedLotId} onSelectLot={onSelectLot}
            roleView={roleView} userLocation={userLocation} onPickLocation={pickerMode ? onPickLocation : undefined} />
        )}
      </div>
      {lots.filter((lot) => !validCoordinates(lot.latitude, lot.longitude)).map((lot) => (
        <p key={lot.id} className="text-xs">{lot.name} — Chưa có tọa độ hợp lệ</p>
      ))}
      {!selectedLot && !pickerMode && (
        <p className="text-xs text-text-secondary">Chọn một bãi có tọa độ trên bản đồ để chỉ đường.</p>
      )}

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
