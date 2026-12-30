import type { ApiResult } from "@smartpark/ui";
import type { CreateTopupOrderRequest, TopupCatalogResponse, TopupOrderResponse } from "../types/topup-gateway-contract";
import { generateTopupIntentKey } from "../lib/topup-order";

type Fetcher = <T>(path: string, options?: { method?: "GET" | "POST"; idempotencyKey?: string; body?: unknown }) => Promise<ApiResult<T>>;

async function bounded<T>(request: Promise<ApiResult<T>>, ms: number): Promise<ApiResult<T>> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<ApiResult<T>>(resolve => {
        timer = window.setTimeout(() => resolve({ ok: false, status: 408 }), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

export function createTopupApi(fetcher: Fetcher) {
  return {
    async getTopupCatalogLive() {
      const res = await bounded(fetcher<TopupCatalogResponse>("/api/v1/me/wallet/topups/catalog"), 8_000);
      return { ok: res.ok && Boolean(res.data), status: res.status, data: res.data, message: res.errorMessage };
    },
    async createTopupOrderLive(payload: CreateTopupOrderRequest, options?: { idempotencyKey?: string }) {
      const res = await bounded(fetcher<TopupOrderResponse>("/api/v1/me/wallet/topups/orders", {
        method: "POST", idempotencyKey: options?.idempotencyKey ?? generateTopupIntentKey(), body: payload,
      }), 12_000);
      return {
        ok: res.ok && Boolean(res.data), status: res.status, data: res.data,
        retryable: Boolean(res.offline) || res.status === 0 || res.status === 408 || res.status >= 500,
        message: res.errorMessage,
      };
    },
    async getTopupOrderStatusLive(orderId: string) {
      const res = await bounded(fetcher<TopupOrderResponse>("/api/v1/me/wallet/topups/orders/" + encodeURIComponent(orderId)), 8_000);
      return { ok: res.ok && Boolean(res.data), status: res.status, data: res.data, offline: res.offline, timedOut: res.status === 408 };
    },
  };
}

export type TopupApi = ReturnType<typeof createTopupApi>;
