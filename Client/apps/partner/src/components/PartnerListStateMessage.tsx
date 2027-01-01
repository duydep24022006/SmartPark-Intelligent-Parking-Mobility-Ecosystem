"use client";

import { useState } from "react";
import type { PartnerLoadStatus } from "@/providers/PartnerContext";

type UnconfirmedStatus = Exclude<PartnerLoadStatus, "ready" | "empty">;

/** Derive presentation state from the existing source status, never from an empty array. */
export function partnerListStatus(
  connected: boolean,
  lotStatus: PartnerLoadStatus,
  listStatus: PartnerLoadStatus,
): PartnerLoadStatus {
  if (!connected) return "skipped";
  if (lotStatus === "idle" || lotStatus === "loading") return "loading";
  if (lotStatus === "error" || lotStatus === "forbidden") return lotStatus;
  if (lotStatus !== "ready") return "skipped";
  return listStatus === "idle" ? "loading" : listStatus;
}

export function PartnerListStateMessage({ status, label, onRetry }: {
  status: UnconfirmedStatus;
  label: string;
  onRetry: () => Promise<void>;
}) {
  const [retrying, setRetrying] = useState(false);

  if (status === "loading" || status === "idle" || retrying) {
    return <p role="status" className="text-sm text-text-secondary">Đang tải {label}...</p>;
  }
  if (status === "forbidden") {
    return <p role="alert" className="text-sm text-error">Bạn không có quyền xem {label}.</p>;
  }
  if (status === "skipped") {
    return <p role="status" className="text-sm text-text-secondary">Chưa thể xác nhận {label} từ hệ thống.</p>;
  }

  return (
    <div role="alert" className="flex flex-col items-start gap-2 text-sm text-error">
      <p>Không thể tải {label}. Vui lòng thử lại.</p>
      <button
        type="button"
        className="min-h-11 rounded-md border border-action-blue px-3 font-label text-sm font-semibold text-action-blue focus-visible:ring-2 focus-visible:ring-action-blue"
        onClick={() => {
          setRetrying(true);
          void onRetry().catch(() => undefined).finally(() => setRetrying(false));
        }}
      >
        Tải lại {label}
      </button>
    </div>
  );
}
