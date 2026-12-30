"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import type { ParkingLotsMapProps } from "./google-map";
import { getLotCapacityColorMeta, validCoordinates } from "./google-map-utils";

// Default service-area camera (Vietnam / Hanoi) when picker map has no coordinates yet.
// Never assigns lot lat/lng or directions link until the operator explicitly picks a point.
const VIETNAM_SERVICE_BOUNDS: [[number, number], [number, number]] = [
  [20.95, 105.72],
  [21.1, 105.92],
];

export function StreetMap({
  lots, selectedLotId, onSelectLot, roleView, userLocation, onPickLocation,
}: ParkingLotsMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<{ L: typeof import("leaflet"); map: LeafletMap }>();
  const [tileError, setTileError] = useState(false);
  const boundsKey = useRef("");

  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void import("leaflet").then((L) => {
      if (disposed || !container.current) return;
      const map = L.map(container.current, { zoomSnap: 0.25, maxZoom: 19 });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 19,
        keepBuffer: 0,
        updateWhenIdle: true,
      }).on("tileerror", () => setTileError(true)).on("tileload", () => setTileError(false)).addTo(map);
      const observer = new ResizeObserver(() => map.invalidateSize());
      observer.observe(container.current);
      setInstance({ L, map });
      cleanup = () => {
        observer.disconnect();
        map.remove();
      };
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    if (!instance) return;
    const { L, map } = instance;
    const markers = L.layerGroup().addTo(map);
    const bounds = L.latLngBounds([]);
    for (const lot of lots) {
      const pos = L.latLng(lot.latitude, lot.longitude);
      bounds.extend(pos);
      const own = roleView === "PARTNER" && lot.isOwnLot;
      const selected = lot.id === selectedLotId;
      const meta = getLotCapacityColorMeta(lot.available, lot.capacity);
      const badge = document.createElement("span");
      badge.textContent = (own ? "★" : "") + (lot.capacity ? meta.shortLabel : "P");
      badge.style.cssText = `display:grid;place-items:center;height:100%;border-radius:18px;
        font:bold 12px sans-serif;color:white;background:${meta.hexFill};
        border:3px solid ${own ? "#1d4ed8" : "white"};
        box-shadow:${selected ? "0 0 0 4px #0f2a4a" : "0 2px 5px #0006"}`;
      const title = [lot.name, own && "Bãi của tôi", roleView === "ADMIN" && lot.status,
        lot.capacity && meta.label].filter(Boolean).join(" · ");
      L.marker(pos, {
        title, keyboard: true, riseOnHover: true, zIndexOffset: selected ? 1000 : 0,
        icon: L.divIcon({ html: badge, className: "parking-point", iconSize: [36, 28] }),
      }).bindTooltip(Object.assign(document.createElement("span"), { textContent: title })).on("click", () => onSelectLot?.(lot.id)).addTo(markers);
    }
    if (userLocation && validCoordinates(userLocation.lat, userLocation.lng)) {
      L.circleMarker(userLocation, { radius: 6, fillOpacity: 1 }).bindTooltip("Vị trí của bạn").addTo(markers);
      if (!lots.length) bounds.extend(userLocation);
    }
    // Keep the viewport stable when selecting a marker or refreshing availability.
    const key = bounds.isValid() ? bounds.toBBoxString() : "vietnam-default";
    if (key !== boundsKey.current) {
      boundsKey.current = key;
      if (bounds.isValid()) map.fitBounds(bounds, { paddingTopLeft: [70, 32], paddingBottomRight: [26, 42], maxZoom: 16, animate: false });
      else map.fitBounds(VIETNAM_SERVICE_BOUNDS, { padding: [16, 16], maxZoom: 12, animate: false });
    }
    const pick = ({ latlng }: import("leaflet").LeafletMouseEvent) => {
      const { lat, lng } = latlng.wrap();
      if (validCoordinates(lat, lng)) onPickLocation?.(lat, lng);
    };
    if (onPickLocation) map.on("click", pick);
    return () => {
      map.off("click", pick);
      markers.remove();
    };
  }, [instance, lots, selectedLotId, onSelectLot, roleView, userLocation, onPickLocation]);

  return (
    <>
      <div ref={container} className="h-full w-full" />
      {tileError && <span className="absolute right-1 top-1 z-[1000] bg-white p-1 text-xs">Không tải được nền bản đồ</span>}
    </>
  );
}
