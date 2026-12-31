"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertBanner, formatVnd } from "@smartpark/ui";
import {
  clearPendingTopupOrderId,
  matchesTopupOrderBinding,
  readPendingTopupOrderBinding,
  type TopupOrderBinding,
  type TopupOrderExpectation,
  isTerminalTopupOrderStatus,
  isTopupStorageOwner,
  isValidOrderUuid,
  readPendingTopupOrderId,
} from "@/features/wallet/lib/topup-order";
import type { TopupOrderResponse, TopupOrderStatus } from "@/features/wallet/types/topup-gateway-contract";
import { useGo } from "@/providers/GoContext";

const MAX_AUTO_POLLS = 8;
const POLL_INTERVAL_MS = 2500;

function describeOrderStatus(status: TopupOrderStatus): {
  tone: "info" | "success" | "warning" | "error";
  title: string;
  detail: string;
} {
  switch (status) {
    case "SUCCESS":
      return {
        tone: "success",
        title: "Đã cộng vào ví SmartPark (SUCCESS)",
        detail: "Máy chủ đã xác nhận giao dịch. Kiểm tra số dư ví mới nhất.",
      };
    case "PENDING":
      return {
        tone: "info",
        title: "Đang chờ xác nhận từ cổng thanh toán (PENDING)",
        detail: "Hệ thống chỉ cộng số dư sau khi nhận biên nhận hợp lệ từ cổng thanh toán.",
      };
    case "EXPIRED":
      return {
        tone: "warning",
        title: "Lệnh nạp tiền đã hết hạn (EXPIRED)",
        detail: "Phiên thanh toán đã quá hạn và chưa có xác nhận. Nếu đã chuyển tiền, không nạp lặp lại; vui lòng kiểm tra và đối soát.",
      };
    case "CANCELLED":
      return {
        tone: "warning",
        title: "Giao dịch đã hủy (CANCELLED)",
        detail: "Lệnh nạp đã bị hủy trên cổng thanh toán, số dư ví không thay đổi.",
      };
    case "DISPUTED":
      return {
        tone: "warning",
        title: "Giao dịch đang đối soát (DISPUTED)",
        detail: "Biên nhận đang được bộ phận đối soát kiểm tra. Vui lòng không nạp lặp lại cho cùng giao dịch này.",
      };
    case "FAILED":
    default:
      return {
        tone: "error",
        title: "Thanh toán không thành công (FAILED)",
        detail: "Cổng thanh toán từ chối giao dịch. Số dư ví không bị ảnh hưởng.",
      };
  }
}

type OrderSelectorProps = {
  newOrderId?: string | null;
  newOrderExpectation?: TopupOrderExpectation | null;
  onDismiss?: () => void;
  onTrackingChange?: (tracking: boolean) => void;
};

export function TopupOrderStatusCard({ newOrderId, newOrderExpectation, onDismiss, onTrackingChange }: OrderSelectorProps = {}) {
  const { userSmartId } = useGo();
  return <OrderSelector key={userSmartId} newOrderId={newOrderId} newOrderExpectation={newOrderExpectation} onDismiss={onDismiss} onTrackingChange={onTrackingChange} />;
}

function OrderSelector({ newOrderId, newOrderExpectation, onDismiss, onTrackingChange }: OrderSelectorProps) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const { userSmartId } = useGo();
  const query = searchParams.get("orderId");
  const [savedId, setSavedId] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  useEffect(() => { if (isTopupStorageOwner(userSmartId)) setSavedId(readPendingTopupOrderId()); }, [userSmartId]);
  // An older terminal return URL may coexist with the current pending order.
  // Skip the dismissed candidate immediately; do not wait for router.replace.
  const candidate = [newOrderId, isValidOrderUuid(query) ? query : null, savedId]
    .find(id => id && id !== dismissed) ?? null;
  const tracking = isTopupStorageOwner(userSmartId) && Boolean(candidate);
  useEffect(() => { onTrackingChange?.(tracking); }, [tracking, onTrackingChange]);
  if (!tracking || !candidate) return null;
  const binding: TopupOrderBinding = newOrderExpectation?.orderId === candidate
    ? { kind: "BOUND", expectation: newOrderExpectation }
    : readPendingTopupOrderBinding(userSmartId, candidate);
  return <TrackedOrder key={candidate} trackedOrderId={candidate} initialBinding={binding} dismiss={() => {
    setDismissed(candidate);
    const currentPendingId = readPendingTopupOrderId();
    if (currentPendingId === candidate) {
      clearPendingTopupOrderId();
      setSavedId(null);
    } else {
      setSavedId(currentPendingId);
    }
    if (newOrderId === candidate) onDismiss?.();
    const params = new URLSearchParams(searchParams.toString());
    params.delete("orderId");
    router.replace(pathname + (params.size ? "?" + params.toString() : ""));
  }} />;
}

function TrackedOrder({ trackedOrderId, initialBinding, dismiss }: { trackedOrderId: string; initialBinding: TopupOrderBinding; dismiss: () => void }) {
  const { getTopupOrderStatusLive, refreshExtrasLive, userSmartId } = useGo();
  // Pin the binding for this keyed order, including after terminal cleanup removes storage.
  const [binding] = useState(initialBinding);
  const [order, setOrder] = useState<TopupOrderResponse | null>(null);
  const [networkNotice, setNetworkNotice] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [autoPollExhausted, setAutoPollExhausted] = useState(false);
  const settledRef = useRef(false);
  const busy = useRef(false);
  const generation = useRef(0);
  const checkOrderOnce = useCallback(async (): Promise<TopupOrderStatus | "NETWORK_TRANSIENT"> => {
    if (busy.current) return "NETWORK_TRANSIENT";
    busy.current = true;
    const epoch = generation.current;
    setChecking(true);
    try {
      const res = await getTopupOrderStatusLive(trackedOrderId);
      if (generation.current !== epoch || !isTopupStorageOwner(userSmartId)) return "NETWORK_TRANSIENT";
      if (!res.ok || !matchesTopupOrderBinding(res.data, trackedOrderId, binding)) {
        setNetworkNotice("Không thể xác nhận trạng thái lúc này. Vui lòng kiểm tra lại.");
        return "NETWORK_TRANSIENT";
      }
      setNetworkNotice(null);
      setOrder(res.data);
      if (isTerminalTopupOrderStatus(res.data.status)) {
        if (readPendingTopupOrderId() === trackedOrderId) clearPendingTopupOrderId();
        if (res.data.status === "SUCCESS" && !settledRef.current) {
          settledRef.current = true;
          await refreshExtrasLive();
        }
      }
      return res.data.status;
    } catch {
      if (generation.current === epoch) setNetworkNotice("Không thể xác nhận trạng thái lúc này. Vui lòng kiểm tra lại.");
      return "NETWORK_TRANSIENT";
    } finally {
      if (generation.current === epoch) {
        busy.current = false;
        setChecking(false);
      }
    }
  }, [getTopupOrderStatusLive, refreshExtrasLive, trackedOrderId, binding, userSmartId]);

  useEffect(() => {
    const epoch = generation.current;
    let cancelled = false;
    let timer: number | undefined;
    let count = 0;
    async function poll() {
      if (cancelled) return;
      const status = await checkOrderOnce();
      if (cancelled) return;
      if (status !== "NETWORK_TRANSIENT" && isTerminalTopupOrderStatus(status)) return;
      if (++count >= MAX_AUTO_POLLS) { setAutoPollExhausted(true); return; }
      timer = window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
    }
    void poll();
    return () => {
      cancelled = true;
      generation.current = epoch + 1;
      busy.current = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [checkOrderOnce]);

  const meta = networkNotice
    ? { tone: "warning" as const, title: "Chưa xác nhận được trạng thái lệnh nạp", detail: order ? "Trạng thái đã tải gần nhất: " + order.status + ". Không nạp lặp lại khi chưa có xác nhận mới." : "Chưa có trạng thái được máy chủ xác nhận. Không nạp lặp lại." }
    : order
    ? describeOrderStatus(order.status)
    : {
        tone: "info" as const,
        title: "Đang tra cứu trạng thái lệnh nạp cổng thanh toán...",
        detail: "Vui lòng chờ trong giây lát, không tự động chuyển sang nạp thử trực tiếp.",
      };

  const canManualRecheck =
    !checking && (!order || !isTerminalTopupOrderStatus(order.status) || Boolean(networkNotice));

  return (
    <div className="flex flex-col gap-2" data-testid="topup-order-status-card">
      <AlertBanner tone={meta.tone} title={meta.title}>
        <div className="flex flex-col gap-2">
          <span>{meta.detail}</span>
          {binding.kind === "UNBOUND" ? (
            <span className="text-xs">Chỉ tra cứu theo mã lệnh; không có dữ liệu để đối chiếu kênh và mệnh giá đã chọn trước đó.</span>
          ) : binding.kind === "INVALID" ? (
            <span className="text-xs">Dữ liệu đối chiếu lệnh không hợp lệ. Không xác nhận thanh toán hoặc nạp lặp lại.</span>
          ) : null}
          {order ? (
            <span className="font-mono text-xs">
              Mã lệnh: {order.orderId.slice(0, 8).toUpperCase()} • Số tiền: {formatVnd(order.amount)}
              {order.bonusAmount > 0 ? ` (+${formatVnd(order.bonusAmount)} thưởng)` : ""}
            </span>
          ) : null}
          {networkNotice ? <span className="text-xs font-medium">{networkNotice}</span> : null}
          {autoPollExhausted && order?.status === "PENDING" ? (
            <span className="text-xs">
              Đã tạm dừng tự động kiểm tra định kỳ để tiết kiệm kết nối. Bạn có thể bấm kiểm tra thủ công bên dưới.
            </span>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {canManualRecheck ? (
              <button
                type="button"
                onClick={() => void checkOrderOnce()}
                className="min-h-[44px] rounded-lg bg-primary-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-navy-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-blue"
              >
                {checking ? "Đang kiểm tra..." : "Kiểm tra lại trạng thái"}
              </button>
            ) : null}
            {order?.status === "SUCCESS" ? (
              <Link
                href="/wallet"
                className="inline-flex min-h-[44px] items-center rounded-lg bg-action-blue px-3 py-1.5 text-xs font-semibold text-on-action-blue underline-offset-2 hover:bg-action-blue-hover"
              >
                Xem số dư ví →
              </Link>
            ) : null}
            {order && isTerminalTopupOrderStatus(order.status) ? (
              <button
                type="button"
                onClick={dismiss}
                className="min-h-[44px] rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-text-main hover:bg-surface-subtle"
              >
                Đóng thông báo lệnh cũ
              </button>
            ) : null}
          </div>
        </div>
      </AlertBanner>
    </div>
  );
}
