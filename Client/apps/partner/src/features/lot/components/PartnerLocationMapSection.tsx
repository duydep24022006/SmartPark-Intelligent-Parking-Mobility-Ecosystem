"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { MapPin } from "lucide-react";
import {
  AlertBanner,
  LocationCoordinatePicker,
  validCoordinates,
  hasCoordinates,
  computeDistanceKm,
  getLotCapacityColorMeta,
  type LotLocationSource,
  type MapLotPoint,
} from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

export function PartnerLocationMapSection() {
  const { role, currentLot, publicLots, updateLotLocationLive } = usePartner();

  const [locAddress, setLocAddress] = useState(currentLot.address);
  const [locLat, setLocLat] = useState(currentLot.latitude !== null ? currentLot.latitude.toFixed(6) : "");
  const [locLng, setLocLng] = useState(currentLot.longitude !== null ? currentLot.longitude.toFixed(6) : "");
  const [locSource, setLocSource] = useState<LotLocationSource>("COORDINATE");
  const [selectedMapLotId, setSelectedMapLotId] = useState<string>(currentLot.id);
  const [locFeedback, setLocFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [locSaving, setLocSaving] = useState(false);

  useEffect(() => {
    setLocAddress(currentLot.address);
    setLocLat(currentLot.latitude !== null ? currentLot.latitude.toFixed(6) : "");
    setLocLng(currentLot.longitude !== null ? currentLot.longitude.toFixed(6) : "");
    setSelectedMapLotId(currentLot.id);
  }, [currentLot.id, currentLot.address, currentLot.latitude, currentLot.longitude]);

  const partnerMapLots: MapLotPoint[] = useMemo(() => {
    const ownLat = currentLot.latitude;
    const ownLng = currentLot.longitude;
    const points: MapLotPoint[] = [];
    const seen = new Set<string>();

    for (const pl of publicLots) {
      if (!hasCoordinates(pl)) continue;
      seen.add(pl.id);
      const isOwn = pl.id === currentLot.id;
      points.push({
        id: pl.id,
        name: pl.name,
        address: pl.address,
        latitude: pl.latitude,
        longitude: pl.longitude,
        available: pl.available,
        capacity: pl.capacity,
        motorbikeCapacity: pl.motorbikeCapacity ?? 0,
        motorbikeAvailable: pl.motorbikeAvailable ?? 0,
        carCapacity: pl.carCapacity ?? 0,
        carAvailable: pl.carAvailable ?? 0,
        lotType: pl.lotType,
        status: pl.status,
        isOwnLot: isOwn,
        distanceKm: isOwn
          ? 0
          : ownLat !== null && ownLng !== null && validCoordinates(ownLat, ownLng)
            ? computeDistanceKm(ownLat, ownLng, pl.latitude, pl.longitude)
            : null,
      });
    }

    if (currentLot.id && !seen.has(currentLot.id) && ownLat !== null && ownLng !== null && validCoordinates(ownLat, ownLng)) {
      points.unshift({
        id: currentLot.id,
        name: currentLot.name,
        address: currentLot.address,
        latitude: ownLat,
        longitude: ownLng,
        available: Math.max(0, currentLot.capacity - currentLot.present - currentLot.held),
        capacity: currentLot.capacity,
        isOwnLot: true,
        distanceKm: 0,
      });
    }

    return points.sort((a, b) => (a.isOwnLot ? -1 : b.isOwnLot ? 1 : (a.distanceKm ?? 999) - (b.distanceKm ?? 999)));
  }, [publicLots, currentLot]);

  const competitors = useMemo(
    () => partnerMapLots.filter((p) => !p.isOwnLot),
    [partnerMapLots]
  );

  async function handleSaveLocation() {
    if (role !== "OWNER") {
      setLocFeedback({ tone: "error", text: "Chỉ Chủ bãi (OWNER) mới được thay đổi vị trí & tọa độ bãi xe." });
      return;
    }
    const latNum = Number(locLat);
    const lngNum = Number(locLng);
    if (!locLat.trim() || !locLng.trim() || !validCoordinates(latNum, lngNum)) {
      setLocFeedback({ tone: "error", text: "Vĩ độ / Kinh độ không hợp lệ." });
      return;
    }
    setLocSaving(true);
    const res = await updateLotLocationLive({
      address: locAddress.trim(),
      latitude: latNum,
      longitude: lngNum,
      locationSource: locSource,
    });
    setLocSaving(false);
    setLocFeedback({ tone: res.ok ? "success" : "error", text: res.message });
  }

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border-default bg-surface p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-5 w-5 text-action-blue" aria-hidden="true" />
          <div>
            <h2 className="font-title text-section-title text-text-main">
              Bản đồ khu vực, Đối thủ cạnh tranh &amp; Định vị bãi xe
            </h2>
            <p className="text-xs text-text-secondary">
              Theo dõi vị trí bãi của bạn so với {competitors.length} bãi xe lân cận trên bản đồ (khoảng cách &amp; sức chứa Xe máy / Ô tô)
            </p>
          </div>
        </div>
      </div>

      {!hasCoordinates(currentLot) && <p className="text-xs">Bãi của tôi chưa có tọa độ hợp lệ.</p>}
      {publicLots.filter((lot) => lot.id !== currentLot.id && !hasCoordinates(lot)).map((lot) => (
        <p key={lot.id} className="text-xs">{lot.name} — Chưa có tọa độ hợp lệ</p>
      ))}
      {partnerMapLots.length > 0 ? (
        <ParkingLotsMap
          lots={partnerMapLots}
          selectedLotId={selectedMapLotId}
          onSelectLot={(id) => setSelectedMapLotId(id)}
          roleView="PARTNER"
          heightClass="h-[320px]"
          title="Bản đồ bãi xe của tôi & đối thủ lân cận"
        />
      ) : null}

      {competitors.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold text-primary-navy">
            Các bãi xe đối thủ cạnh tranh ở gần (xếp theo khoảng cách)
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {competitors.map((c) => {
              const cMeta = getLotCapacityColorMeta(c.available, c.capacity);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedMapLotId(c.id)}
                  className={`flex flex-col gap-1 rounded-lg p-3 text-left text-xs transition-all ${cMeta.cardBorderClass} ${
                    selectedMapLotId === c.id ? "ring-2 ring-action-blue/50" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-text-main">{c.name}</span>
                    <div className="flex items-center gap-1">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${cMeta.badgeClass}`}>
                        {cMeta.label}
                      </span>
                      <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-text-secondary">
                        {c.distanceKm ?? 0} km
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] text-text-secondary">{c.address}</div>
                  <div className="flex gap-3 text-[11px] font-medium text-primary-navy">
                    <span>Xe máy: còn {c.motorbikeAvailable ?? 0}/{c.motorbikeCapacity ?? 0}</span>
                    <span>Ô tô: còn {c.carAvailable ?? 0}/{c.carCapacity ?? 0}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="border-t border-border-default pt-4">
        <LocationCoordinatePicker
          address={locAddress}
          latitude={locLat}
          longitude={locLng}
          disabled={role !== "OWNER"}
          onChange={({ address: nextAddr, latitude: nextLat, longitude: nextLng, locationSource: nextSrc }) => {
            setLocAddress(nextAddr);
            setLocLat(nextLat);
            setLocLng(nextLng);
            setLocSource(nextSrc);
          }}
        />
      </div>

      {role === "OWNER" ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={locSaving}
            onClick={handleSaveLocation}
            className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white hover:bg-action-blue/90 disabled:opacity-60"
          >
            {locSaving ? "Đang lưu vào cơ sở dữ liệu..." : "Lưu địa chỉ & tọa độ Google Maps"}
          </button>
        </div>
      ) : null}

      {locFeedback ? (
        <AlertBanner tone={locFeedback.tone}>{locFeedback.text}</AlertBanner>
      ) : null}
    </section>
  );
}
