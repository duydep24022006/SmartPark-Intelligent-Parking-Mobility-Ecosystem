"use client";

// SRS Traceability: U05-U07 (Discover Nearby Parking Lots by Capacity & Type Filter)
import Link from "next/link";
import { useState } from "react";
import { MapPin, Search } from "lucide-react";
import { StatusBadge } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/components/GoContext";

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
  const { publicLots } = useGo();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("ALL");

  const filtered = publicLots.filter((l) => {
    const matchType = typeFilter === "ALL" || l.lotType === typeFilter;
    const q = query.trim().toLowerCase();
    const matchQuery =
      !q ||
      l.name.toLowerCase().includes(q) ||
      l.address.toLowerCase().includes(q) ||
      (LOT_TYPE_VI[l.lotType] ?? l.lotType).toLowerCase().includes(q);
    return matchType && matchQuery;
  });

  return (
    <GoShell headerTitle="Tìm bãi gửi xe" headerSubtitle="Hiển thị sức chứa còn trống thực tế">
      <label className="relative flex items-center">
        <span className="sr-only">Tìm bãi xe theo tên hoặc khu vực</span>
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-text-secondary" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm bãi xe theo tên, địa chỉ, loại bãi..."
          className="min-h-[48px] w-full rounded-xl border border-border-strong bg-surface pl-10 pr-4 text-body-sm"
        />
      </label>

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

      <div className="flex flex-col gap-3">
        {filtered.length === 0 ? (
          <p className="rounded-xl border border-border-default bg-surface p-5 text-center text-sm text-text-secondary">
            {publicLots.length === 0
              ? "Đang tải danh sách bãi xe từ PostgreSQL..."
              : "Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại."}
          </p>
        ) : null}
        {filtered.map((lot) => {
          const usedPct = lot.capacity > 0 ? Math.min(100, Math.round(((lot.present + lot.held) / lot.capacity) * 100)) : 0;
          return (
            <article
              key={lot.id}
              className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-title text-card-title text-text-main">{lot.name}</h2>
                  <p className="flex items-center gap-1 text-body-sm text-text-secondary">
                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {lot.address} • {LOT_TYPE_VI[lot.lotType] ?? lot.lotType}
                    </span>
                  </p>
                </div>
                <StatusBadge tone={lot.available > 10 ? "success" : lot.available > 0 ? "warning" : "error"}>
                  Còn {lot.available}/{lot.capacity}
                </StatusBadge>
              </div>
              <div className="flex flex-col gap-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                  <div
                    className={`h-full rounded-full ${usedPct >= 90 ? "bg-error" : usedPct >= 70 ? "bg-brand-yellow" : "bg-action-blue"}`}
                    style={{ width: `${usedPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-text-secondary">
                  <span>Đang gửi: {lot.present} xe</span>
                  <span>Đang giữ suất: {lot.held} chỗ</span>
                </div>
              </div>
              <Link
                href={`/booking?lotId=${lot.id}`}
                className="flex min-h-[44px] items-center justify-center rounded-lg bg-action-blue font-label text-label-sm text-on-action-blue"
              >
                Đặt chỗ giữ suất tại bãi này
              </Link>
            </article>
          );
        })}
      </div>
    </GoShell>
  );
}
