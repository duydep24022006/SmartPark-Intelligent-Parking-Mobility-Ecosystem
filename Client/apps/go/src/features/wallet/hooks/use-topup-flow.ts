"use client";

import { useEffect, useRef, useState } from "react";
import { useGo } from "@/providers/GoContext";
import { generateTopupIntentKey, isValidOrderUuid, safeSandboxCheckoutUrl, savePendingTopupOrderId, readPendingTopupOrderId, readTopupRetryIntent, saveTopupRetryIntent, isTopupStorageOwner, clearTopupRetryIntent, isTerminalTopupOrderStatus, type TopupRetryIntent } from "../lib/topup-order";
import type { TopupCatalogResponse } from "../types/topup-gateway-contract";

export function useTopupFlow() {
  const { mainBalance, bonusBalance, getTopupCatalogLive, createTopupOrderLive, userSmartId } = useGo();
  const [catalog, setCatalog] = useState<TopupCatalogResponse | null>(null);
  const [selection, setSelection] = useState("");
  const [method, setMethod] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(false);
  const [catalogAttempt, setCatalogAttempt] = useState(0);
  const [orderId, setOrderId] = useState<string | null>(null);
  const [tracking, setTracking] = useState(false);
  const inFlight = useRef(false);
  const alive = useRef(false);
  const intent = useRef<TopupRetryIntent | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    if (!isTopupStorageOwner(userSmartId)) return;
    let cancelled = false;
    const saved = readTopupRetryIntent(userSmartId);
    intent.current = saved;
    setRetry(Boolean(saved));
    setNotice(saved ? "Lệnh nạp trước chưa được xác nhận. Vui lòng thử lại an toàn." : "");
    setCatalog(null);
    void getTopupCatalogLive().then(res => {
      if (cancelled) return;
      if (!res.ok || !res.data) {
        setNotice("Không thể tải danh mục nạp tiền. Vui lòng thử lại.");
        return;
      }
      setCatalog(res.data);
      setSelection(saved?.packageId ?? res.data.packages.find(p => isValidOrderUuid(p.packageId))?.packageId ?? "");
      setMethod(saved?.provider ?? res.data.channels.find(c => c.provider === "VNPAY")?.provider ?? "");
    }).catch(() => { if (!cancelled) setNotice("Không thể tải danh mục nạp tiền."); });
    return () => { cancelled = true; };
  }, [getTopupCatalogLive, userSmartId, catalogAttempt]);

  const selected = catalog?.packages.find(p => p.packageId === selection);

  async function handleConfirm() {
    if (inFlight.current || !selected || method !== "VNPAY" || orderId || tracking ||
        (isTopupStorageOwner(userSmartId) && readPendingTopupOrderId())) return;
    inFlight.current = true;
    setSubmitting(true);
    setNotice("");
    const activeIntent = intent.current ?? { packageId: selection, provider: "VNPAY" as const, key: generateTopupIntentKey() };
    if (activeIntent.packageId !== selection || activeIntent.provider !== method ||
        !saveTopupRetryIntent(userSmartId, activeIntent)) {
      inFlight.current = false;
      setSubmitting(false);
      setNotice("Không thể lưu mã khôi phục giao dịch. Không gửi yêu cầu nạp tiền.");
      return;
    }
    intent.current = activeIntent;
    try {
      const res = await createTopupOrderLive({ provider: method, packageId: selection }, { idempotencyKey: activeIntent.key });
      if (!alive.current || !isTopupStorageOwner(userSmartId)) return;
      if (!res.ok || !res.data) {
        setRetry(res.retryable);
        setNotice(res.retryable ? "Chưa xác nhận được lệnh nạp. Thử lại an toàn với cùng mã giao dịch." : "Không thể tạo lệnh nạp. Vui lòng kiểm tra lại.");
        if (!res.retryable) { intent.current = null; clearTopupRetryIntent(); }
        return;
      }
      const order = res.data;
      if (!isValidOrderUuid(order.orderId)) {
        setRetry(true);
        setNotice("Phản hồi máy chủ không hợp lệ. Vui lòng thử lại an toàn.");
        return;
      }
      const storedPending = order.status === "PENDING" && savePendingTopupOrderId(order.orderId);
      if (storedPending || isTerminalTopupOrderStatus(order.status)) {
        intent.current = null;
        clearTopupRetryIntent();
        setRetry(false);
      }
      const checkout = safeSandboxCheckoutUrl(order.checkoutUrl);
      if (storedPending && checkout) {
        window.location.assign(checkout);
      } else {
        setOrderId(order.orderId);
        setNotice("Đã nhận lệnh nạp. Kiểm tra trạng thái bên dưới; không chuyển sang nạp trực tiếp.");
      }
    } catch {
      if (alive.current) { setRetry(true); setNotice("Chưa xác nhận được lệnh nạp. Vui lòng thử lại an toàn."); }
    } finally {
      inFlight.current = false;
      if (alive.current) setSubmitting(false);
    }
  }

  return { mainBalance, bonusBalance, catalog, selection, method, submitting, notice, retry, orderId, tracking,
    selected, setCatalogAttempt, setOrderId, setTracking, setSelection, setMethod, setRetry, setNotice, inFlight, intent, handleConfirm };
}
