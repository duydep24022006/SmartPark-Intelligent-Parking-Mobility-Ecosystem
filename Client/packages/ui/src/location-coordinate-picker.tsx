"use client";

import { useState } from "react";
import { Link2, LocateFixed, MapPin } from "lucide-react";
import {
  formatCoordinateAddress,
  validCoordinates,
  parseGoogleMapsCoordinateInput,
  resolveGoogleMapsAddress,
  type LotLocationSource,
} from "./google-map-utils";

export interface LocationCoordinatePickerProps {
  address: string;
  latitude: string;
  longitude: string;
  disabled?: boolean;
  /** Disable device GPS tab for back-office Control Admin KYC so admin office GPS is never saved as lot location */
  allowCurrentGps?: boolean;
  onChange: (next: {
    address: string;
    latitude: string;
    longitude: string;
    locationSource: LotLocationSource;
  }) => void;
}

/**
 * Bộ chọn định vị Google Maps 2 chế độ cho đăng ký & cập nhật bãi xe:
 * 1. Định vị hiện tại (GPS thiết bị -> tự lấy tọa độ & địa chỉ Google Maps) — chỉ bật cho chủ bãi tại hiện trường
 * 2. Định vị theo tọa độ hoặc link Google Maps do bãi xe cung cấp
 */
export function LocationCoordinatePicker({
  address,
  latitude,
  longitude,
  disabled = false,
  allowCurrentGps = true,
  onChange,
}: LocationCoordinatePickerProps) {
  const [mode, setMode] = useState<"GPS" | "MANUAL">(allowCurrentGps ? "GPS" : "MANUAL");
  const [pasteInput, setPasteInput] = useState("");
  const [status, setStatus] = useState<{ tone: "info" | "success" | "error"; text: string } | null>(null);
  const [locating, setLocating] = useState(false);

  async function applyCoordinates(lat: number, lng: number, source: LotLocationSource, successPrefix: string) {
    const latStr = lat.toFixed(6);
    const lngStr = lng.toFixed(6);
    const resolvedAddress = address.trim() && !address.startsWith("Tọa độ Google Maps (") ? address : await resolveGoogleMapsAddress(lat, lng);
    onChange({
      address: resolvedAddress,
      latitude: latStr,
      longitude: lngStr,
      locationSource: source,
    });
    setStatus({
      tone: "success",
      text: `${successPrefix}: ${latStr}, ${lngStr} — ${resolvedAddress}`,
    });
  }

  function handleLocateCurrent() {
    if (disabled) return;
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus({ tone: "error", text: "Trình duyệt không hỗ trợ định vị GPS hiện tại." });
      return;
    }
    setLocating(true);
    setStatus({ tone: "info", text: "Đang lấy định vị GPS hiện tại từ thiết bị..." });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const lat = Math.round(pos.coords.latitude * 1_000_000) / 1_000_000;
        const lng = Math.round(pos.coords.longitude * 1_000_000) / 1_000_000;
        void applyCoordinates(lat, lng, "GPS", "Đã định vị GPS hiện tại");
      },
      () => {
        setLocating(false);
        setStatus({
          tone: "error",
          text: "Chưa cấp quyền vị trí GPS. Bạn có thể chuyển sang tab 'Tọa độ / Link Google Maps' để nhập tọa độ cung cấp.",
        });
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function handleParseCoordinateOrLink() {
    if (disabled) return;
    const parsed = parseGoogleMapsCoordinateInput(pasteInput);
    if (!parsed) {
      setStatus({
        tone: "error",
        text: "Không nhận diện được tọa độ. Hãy nhập dạng '21.036900, 105.782400' hoặc dán link Google Maps có chứa tọa độ.",
      });
      return;
    }
    const isLink = /maps|google\.com/i.test(pasteInput);
    void applyCoordinates(parsed.lat, parsed.lng, isLink ? "GOOGLE_MAPS" : "COORDINATE", "Đã áp dụng tọa độ Google Maps");
  }

  function handleManualLatLngChange(nextLat: string, nextLng: string) {
    const latNum = Number(nextLat);
    const lngNum = Number(nextLng);
    const autoAddr =
      !address.trim() || address.startsWith("Tọa độ Google Maps (")
        ? nextLat.trim() && nextLng.trim() && validCoordinates(latNum, lngNum)
          ? formatCoordinateAddress(latNum, lngNum)
          : ""
        : address;
    onChange({
      address: autoAddr,
      latitude: nextLat,
      longitude: nextLng,
      locationSource: "COORDINATE",
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface-bg p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-navy">
          <MapPin className="h-4 w-4 text-action-blue" aria-hidden="true" />
          <span>
            {allowCurrentGps
              ? "Chọn phương thức định vị địa chỉ bãi xe (Google Maps)"
              : "Định vị địa chỉ bãi xe bằng Tọa độ thực tế / Link Google Maps hoặc chấm bản đồ"}
          </span>
        </div>
        {allowCurrentGps ? (
          <div className="flex rounded-lg border border-border-default bg-surface p-0.5 text-xs">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setMode("GPS")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                mode === "GPS" ? "bg-action-blue text-white" : "text-text-secondary hover:text-text-main"
              }`}
            >
              <LocateFixed className="h-3.5 w-3.5" aria-hidden="true" />
              <span>1. Định vị hiện tại</span>
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => setMode("MANUAL")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold transition-colors ${
                mode === "MANUAL" ? "bg-action-blue text-white" : "text-text-secondary hover:text-text-main"
              }`}
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>2. Tọa độ / Link Google Maps</span>
            </button>
          </div>
        ) : (
          <span className="rounded-md bg-surface px-2.5 py-1 text-[11px] font-medium text-text-secondary">
            Không dùng GPS thiết bị quản trị viên
          </span>
        )}
      </div>

      {allowCurrentGps && mode === "GPS" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-action-blue/30 bg-action-blue/5 p-3">
          <p className="text-xs text-text-main">
            Hệ thống sẽ lấy tọa độ GPS hiện tại tại cổng bãi xe để tự động ghim Google Maps và làm điểm đến chỉ đường cho tài xế.
          </p>
          <button
            type="button"
            disabled={disabled || locating}
            onClick={handleLocateCurrent}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg bg-action-blue px-3.5 text-xs font-semibold text-white hover:bg-action-blue/90 disabled:opacity-60"
          >
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
            <span>{locating ? "Đang định vị..." : "Lấy định vị hiện tại (GPS)"}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              disabled={disabled}
              value={pasteInput}
              onChange={(e) => setPasteInput(e.target.value)}
              placeholder="Dán link Google Maps hoặc nhập tọa độ (vd: 21.036900, 105.782400)"
              className="min-h-[40px] flex-1 rounded-lg border border-border-strong bg-surface px-3 text-xs disabled:bg-surface-subtle"
            />
            <button
              type="button"
              disabled={disabled}
              onClick={handleParseCoordinateOrLink}
              className="min-h-[40px] shrink-0 rounded-lg bg-primary-navy px-3.5 text-xs font-semibold text-white hover:bg-primary-navy-hover disabled:opacity-60"
            >
              Áp dụng tọa độ
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-4">
        <label className="flex flex-col gap-1 text-xs md:col-span-2">
          <span className="font-semibold">Địa chỉ hiển thị (tự lưu theo tọa độ Google Maps nếu để trống)</span>
          <input
            type="text"
            disabled={disabled}
            value={address}
            onChange={(e) => onChange({ address: e.target.value, latitude, longitude, locationSource: mode === "GPS" ? "GPS" : "COORDINATE" })}
            placeholder="Tọa độ Google Maps (21.036900, 105.782400)"
            className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 text-sm disabled:bg-surface-subtle"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Vĩ độ (Latitude) *</span>
          <input
            type="number"
            step="0.000001"
            required
            disabled={disabled}
            value={latitude}
            onChange={(e) => handleManualLatLngChange(e.target.value, longitude)}
            className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 font-mono text-sm disabled:bg-surface-subtle"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Kinh độ (Longitude) *</span>
          <input
            type="number"
            step="0.000001"
            required
            disabled={disabled}
            value={longitude}
            onChange={(e) => handleManualLatLngChange(latitude, e.target.value)}
            className="min-h-[40px] rounded-lg border border-border-strong bg-surface px-3 font-mono text-sm disabled:bg-surface-subtle"
          />
        </label>
      </div>

      {status ? (
        <p
          className={`text-xs font-medium ${
            status.tone === "error"
              ? "text-error"
              : status.tone === "success"
                ? "text-emerald-700"
                : "text-action-blue"
          }`}
        >
          {status.text}
        </p>
      ) : null}
    </div>
  );
}
