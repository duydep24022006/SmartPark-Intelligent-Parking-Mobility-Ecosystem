"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useGo } from "@/providers/GoContext";
import {
  clearTopupRetryIntent, generateTopupIntentKey, isTopupPackageEligible,
  isTopupProvider, isTopupStorageOwner, readPendingTopupOrderId,
  readTopupRetryIntent, safeSandboxCheckoutUrl, savePendingTopupOrder,
  saveTopupRetryIntent, type TopupOrderExpectation, type TopupRetryIntent,
} from "../lib/topup-order";
import type { TopupCatalogResponse, TopupProvider } from "../types/topup-gateway-contract";

export function useTopupFlow() {
  const { backendConnected, walletSnapshotId, mainBalance, bonusBalance, getTopupCatalogLive, createTopupOrderLive, userSmartId } = useGo();
  const ownerKnown = backendConnected && isTopupStorageOwner(userSmartId);
  const balanceLoaded = ownerKnown && walletSnapshotId !== null;
  const walletUnavailable = ownerKnown && walletSnapshotId === null;
  const [catalog, setCatalog] = useState<TopupCatalogResponse | null>(null);
  const [catalogState, setCatalogState] = useState<"LOADING" | "READY" | "ERROR">("LOADING");
  const [selection, setSelection] = useState("");
  const [method, setMethod] = useState<TopupProvider | "">("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [orderExpectation, setOrderExpectation] = useState<TopupOrderExpectation | null>(null);
  const [tracking, setTracking] = useState(false);
  const inFlight = useRef(false);
  const alive = useRef(false);
  const intent = useRef<TopupRetryIntent | null>(null);

  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!balanceLoaded) {
      setCatalog(null);
      setCatalogState("ERROR");
      return;
    }
    let cancelled = false;
    const saved = readTopupRetryIntent(userSmartId);
    intent.current = saved;
    setRetry(Boolean(saved));
    setNotice(saved ? "Lệnh nạp trước chưa được xác nhận. Vui lòng thử lại an toàn." : "");
    setCatalog(null);
    setCatalogState("LOADING");
    void getTopupCatalogLive().then(res => {
      if (cancelled) return;
      if (!res.ok || !res.data) {
        setCatalogState("ERROR");
        return;
      }
      const data = res.data;
      const enabled = data.channels.map(c => c.provider).filter(isTopupProvider);
      const first = enabled.includes("VNPAY") ? "VNPAY" : enabled[0] ?? "";
      const provider = saved?.provider ?? first;
      setCatalog(data);
      setCatalogState("READY");
      setMethod(provider);
      setSelection(saved?.packageId ?? data.packages.find(p => provider && isTopupPackageEligible(p, provider))?.packageId ?? "");
    }).catch(() => { if (!cancelled) setCatalogState("ERROR"); });
    return () => { cancelled = true; };
  }, [getTopupCatalogLive, userSmartId, walletSnapshotId, balanceLoaded, catalogAttempt]);
  const channels = balanceLoaded ? catalog?.channels.filter(c => isTopupProvider(c.provider)) ?? [] : [];
  const visiblePackages = balanceLoaded && method ? catalog?.packages.filter(p => isTopupPackageEligible(p, method)) ?? [] : [];
  const selected = visiblePackages.find(p => p.packageId === selection);
  const providerEnabled = channels.some(c => c.provider === method);
  const pendingRecovery = balanceLoaded && Boolean(readPendingTopupOrderId());
  const locked = retry || submitting || Boolean(orderId) || tracking || pendingRecovery;
  const canSubmit = Boolean(balanceLoaded && selected && providerEnabled && method && !submitting && !orderId && !tracking && !pendingRecovery);
  const retryUnavailable = retry && (!selected || !providerEnabled);

  function selectProvider(provider: TopupProvider) {
    if (locked || inFlight.current || !channels.some(c => c.provider === provider) || provider === method) return;
    setMethod(provider);
    const eligible = catalog?.packages.filter(p => isTopupPackageEligible(p, provider)) ?? [];
    setSelection(eligible.some(p => p.packageId === selection) ? selection : eligible[0]?.packageId ?? "");
    setNotice("");
  }

  function selectPackage(packageId: string) {
    if (locked || inFlight.current || !visiblePackages.some(p => p.packageId === packageId)) return;
    setSelection(packageId);
    setNotice("");
  }

  async function handleConfirm() {
    if (inFlight.current || !canSubmit || !selected || !method || readPendingTopupOrderId()) return;
    inFlight.current = true;
    setSubmitting(true);
    setNotice("");
    const activeIntent = intent.current ?? { packageId: selection, provider: method, key: generateTopupIntentKey() };
    if (activeIntent.packageId !== selection || activeIntent.provider !== method ||
        !saveTopupRetryIntent(userSmartId, activeIntent)) {
      inFlight.current = false;
      setSubmitting(false);
      setNotice("Không thể lưu mã khôi phục giao dịch. Không gửi yêu cầu nạp tiền.");
      return;
    }
    intent.current = activeIntent;
    const current = () => alive.current && balanceLoaded && isTopupStorageOwner(userSmartId);
    try {
      const res = await createTopupOrderLive({ provider: method, packageId: selection }, { idempotencyKey: activeIntent.key });
      if (!current()) return;
      if (!res.ok || !res.data) {
        // An earlier ambiguous attempt must never be replaced by a fresh key on a later error.
        const uncertain = res.retryable || retry || res.status === 401;
        setRetry(uncertain);
        setNotice(uncertain ? "Chưa xác nhận được lệnh nạp. Thử lại an toàn với cùng mã giao dịch." : "Không thể tạo lệnh nạp. Vui lòng kiểm tra lại.");
        if (!uncertain) { intent.current = null; clearTopupRetryIntent(); }
        return;
      }
      const order = res.data;
      if (order.amount !== selected.amount || order.bonusAmount !== selected.bonusAmount) {
        setRetry(true);
        setNotice("Mệnh giá máy chủ trả về không khớp danh mục. Không chuyển sang cổng thanh toán; vui lòng kiểm tra lại cùng mã giao dịch.");
        return;
      }
      // Track known orders (even a terminal create reply) until the owned status API confirms.
      const expectation = { orderId: order.orderId, provider: method, amount: order.amount, bonusAmount: order.bonusAmount };
      const stored = savePendingTopupOrder(userSmartId, expectation);
      if (stored) {
        intent.current = null;
        clearTopupRetryIntent();
        setRetry(false);
      } else {
        setRetry(true);
      }
      const checkout = safeSandboxCheckoutUrl(order.checkoutUrl, method);
      if (order.status === "PENDING" && stored && checkout) {
        window.location.assign(checkout);
      } else {
        setOrderId(order.orderId);
        setOrderExpectation(expectation);
        setNotice(order.status === "PENDING" && !checkout
          ? "Đã nhận mã lệnh nhưng chưa có liên kết Sandbox hợp lệ. Chỉ kiểm tra trạng thái; không nạp lặp lại."
          : "Đã nhận lệnh nạp. Kiểm tra trạng thái bên dưới; không chuyển sang nạp trực tiếp.");
      }
    } catch {
      if (current()) { setRetry(true); setNotice("Chưa xác nhận được lệnh nạp. Vui lòng thử lại an toàn."); }
    } finally {
      inFlight.current = false;
      if (current()) setSubmitting(false);
    }
  }

  return {
    mainBalance, bonusBalance, balanceLoaded, walletUnavailable,
    catalogState: balanceLoaded ? catalogState : "ERROR" as const, channels, visiblePackages,
    selection, method, submitting, notice, retry, retryUnavailable, orderId, orderExpectation,
    locked, canSubmit, setCatalogAttempt, dismissOrder: () => { setOrderId(null); setOrderExpectation(null); }, setTracking, selectPackage, selectProvider, handleConfirm,
  };
}
