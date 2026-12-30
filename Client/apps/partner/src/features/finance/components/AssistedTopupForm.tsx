"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertBanner, formatVnd } from "@smartpark/ui";
import type { AssistedTopupInput, AssistedTopupResult } from "@/providers/PartnerContext";
import { clearConfirmedIntent, intentScope, makeIntent, normalizeTopupPayload, persistIntent, readIntent, sameIntent, type PendingTopupIntent, type TopupPayload } from "../lib/assisted-topup-intent";

const DENOMINATIONS = [50_000, 100_000, 200_000, 500_000, 1_000_000];
type Review = { payload: TopupPayload; intent: PendingTopupIntent; recovery: boolean };
type Props = {
  lotId: string;
  lotName: string;
  operatorId: string;
  connected: boolean;
  submitTopup: (input: AssistedTopupInput) => Promise<AssistedTopupResult>;
};

export function AssistedTopupForm({ lotId, lotName, operatorId, connected, submitTopup }: Props) {
  const [recipientId, setRecipientId] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [scope, setScope] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingTopupIntent | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const busyRef = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cleanRecipient = recipientId.trim();
  const valid = Boolean(connected && scope && !storageError && !pending?.blocked && cleanRecipient && cleanRecipient.length <= 40 &&
    DENOMINATIONS.includes(Number(amount)) && note.trim().length <= 500);

  useEffect(() => {
    if (!lotId || !operatorId) return;
    let active = true;
    void intentScope(lotId, operatorId).then(key => {
      if (!active) return;
      const stored = readIntent(key);
      setPending(stored);
      setScope(key);
    }).catch(() => { if (active) setStorageError(true); });
    return () => { active = false; };
  }, [lotId, operatorId]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (review && !dialog.open) {
      dialog.showModal();
      titleRef.current?.focus();
    } else if (!review && dialog.open) {
      dialog.close();
    }
  }, [review]);

  async function openReview(event: FormEvent) {
    event.preventDefault();
    if (!valid || !scope || busyRef.current || review) return;
    busyRef.current = true;
    setPreparing(true);
    try {
      const current = readIntent(scope);
      if (current?.blocked) {
        setPending(current);
        return;
      }
      const payload = normalizeTopupPayload(recipientId, Number(amount), note);
      const intent = await makeIntent(payload, scope, current);
      if (current && !sameIntent(current, intent)) {
        setPending(current);
        setFeedback({ tone: "error", text: "Thông tin không khớp yêu cầu đang chờ. Nhập lại đúng SmartID, số tiền và ghi chú cũ; không tạo yêu cầu mới." });
        return;
      }
      setReview({ payload, intent, recovery: Boolean(current) });
    } catch {
      setStorageError(true);
      setFeedback({ tone: "error", text: "Không thể lưu mã khôi phục an toàn. Không gửi yêu cầu." });
    } finally {
      busyRef.current = false;
      setPreparing(false);
    }
  }

  function closeReview() {
    if (busyRef.current) return;
    dialogRef.current?.close();
    setReview(null);
  }

  async function confirmTopup() {
    if (!review || !scope || !connected || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setFeedback(null);
    try {
      // Persist the opaque same-attempt key before any network mutation; fail closed if storage is blocked.
      try {
        const existing = readIntent(scope);
        if (review.recovery && !sameIntent(existing, review.intent)) throw new Error("Pending intent changed");
        persistIntent(scope, review.intent);
        setPending(review.intent);
      } catch {
        setStorageError(true);
        setFeedback({ tone: "error", text: "Không thể lưu mã khôi phục an toàn. Không gửi yêu cầu." });
        return;
      }
      const result = await submitTopup({
        ...review.payload,
        idempotencyKey: review.intent.key,
        expectedLotId: lotId,
        expectedOperatorId: operatorId,
      });
      const matches = result.data?.recipientSmartId?.trim().toUpperCase() === review.payload.recipientSmartId &&
        result.data.amount === review.payload.amount;
      if (result.data && !matches) {
        const blocked = { ...review.intent, blocked: true as const };
        try { persistIntent(scope, blocked); } catch { setStorageError(true); }
        setPending(blocked);
        setFeedback({ tone: "error", text: "Kết quả không khớp thông tin đã xác nhận. Dừng nạp hộ và đối soát với quản lý." });
      } else if (result.ok && result.outcome === "confirmed" && matches) {
        try {
          clearConfirmedIntent(scope, review.intent);
          setPending(null);
          setRecipientId("");
          setAmount("");
          setNote("");
          setFeedback({ tone: "success", text: result.message });
        } catch {
          setStorageError(true);
          setFeedback({ tone: "success", text: result.message + " Không thể xóa mã khôi phục cũ; dừng yêu cầu mới và đối soát." });
        }
      } else if (result.outcome === "rejected" && !review.recovery) {
        // The first attempt was definitively rejected before commit. A recovered attempt
        // may already have committed, so its earlier uncertainty must never be cleared here.
        try { clearConfirmedIntent(scope, review.intent); setPending(null); }
        catch { setStorageError(true); }
        setFeedback({ tone: "error", text: result.message + " Yêu cầu này chưa được thực hiện. Kiểm tra và sửa thông tin trước khi tạo yêu cầu mới." });
      } else {
        setFeedback({ tone: "error", text: result.message + " Chưa xác nhận kết quả. Không thu thêm tiền và không tạo yêu cầu mới; chỉ gửi lại đúng yêu cầu cũ." });
      }
    } catch {
      setFeedback({ tone: "error", text: "Chưa xác nhận kết quả. Không thu thêm tiền; chỉ gửi lại đúng yêu cầu cũ." });
    } finally {
      busyRef.current = false;
      setSubmitting(false);
      closeReview();
    }
  }

  return (
    <section className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-6 min-[1280px]:col-span-5" aria-labelledby="assisted-topup-title">
      <h2 id="assisted-topup-title" className="font-title text-section-title text-text-main">Nạp hộ Ví Khách hàng tại quầy</h2>
      <p className="mt-1 text-body-sm text-text-secondary">Nhập SmartID và mệnh giá khách muốn nạp. Chỉ cộng tiền vào Ví chính sau khi kiểm tra thông tin và xác nhận đã nhận tiền mặt.</p>
      {feedback && <div className="mt-3"><AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner></div>}
      {storageError && <div className="mt-3"><AlertBanner tone="error">Không thể lưu hoặc khôi phục yêu cầu an toàn. Dừng nạp hộ và đối soát với quản lý.</AlertBanner></div>}
      {pending && !storageError && <div className="mt-3"><AlertBanner tone="warning">
        {pending.blocked ? "Kết quả không khớp. Dừng nạp hộ và đối soát với quản lý." : "Có một yêu cầu chưa xác nhận. Không thu thêm tiền. Nhập lại đúng thông tin cũ để gửi lại cùng mã yêu cầu."}
        <p className="mt-1">Chỉ khôi phục trong phiên tab này sau khi tải lại; không đảm bảo khi đổi tab, thiết bị hoặc xóa dữ liệu trình duyệt.</p>
      </AlertBanner></div>}
      <form onSubmit={openReview} className="mt-4 flex flex-col gap-4">
        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
          <span className="font-semibold">SmartID người nhận *</span>
          <input type="text" required maxLength={40} autoComplete="off" spellCheck={false} disabled={submitting || preparing || storageError || pending?.blocked} value={recipientId} onChange={event => setRecipientId(event.target.value)} placeholder="Nhập SmartID trên ứng dụng của khách" className="min-h-11 min-w-0 rounded-md border border-border-strong px-3 font-mono focus:border-action-blue focus:ring-2 focus:ring-action-blue" />
          <span className="text-xs text-text-secondary">Đối chiếu trực tiếp với SmartID khách cung cấp.</span>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
          <span className="font-semibold">Mệnh giá nạp hộ *</span>
          <select required disabled={submitting || preparing || storageError || pending?.blocked} value={amount} onChange={event => setAmount(event.target.value)} className="min-h-11 min-w-0 rounded-md border border-border-strong bg-surface px-3 font-mono focus:border-action-blue focus:ring-2 focus:ring-action-blue">
            <option value="">Chọn số tiền</option>
            {DENOMINATIONS.map(value => <option key={value} value={value}>{formatVnd(value)}</option>)}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1.5 text-sm">
          <span className="font-semibold">Ghi chú ca trực (tùy chọn)</span>
          <input type="text" maxLength={500} disabled={submitting || preparing || storageError || pending?.blocked} value={note} onChange={event => setNote(event.target.value)} placeholder="Ví dụ: Thu tiền mặt ca sáng tại cổng 1" className="min-h-11 min-w-0 rounded-md border border-border-strong px-3 focus:border-action-blue focus:ring-2 focus:ring-action-blue" />
        </label>
        {!valid && <p className="text-xs text-text-secondary">{!connected ? "Chưa xác nhận được bãi và phiên đăng nhập." : !scope ? "Đang kiểm tra mã khôi phục." : "Nhập SmartID và chọn số tiền để tiếp tục."}</p>}
        <button type="submit" disabled={!valid || submitting || preparing} className="min-h-12 rounded-md bg-action-blue px-4 font-label text-label-md text-on-action-blue hover:bg-action-blue-hover disabled:cursor-not-allowed disabled:opacity-50">{preparing ? "Đang kiểm tra…" : pending ? "Kiểm tra yêu cầu đang chờ" : "Kiểm tra thông tin nạp hộ"}</button>
      </form>
      <dialog ref={dialogRef} aria-labelledby="topup-review-title" onCancel={event => { event.preventDefault(); closeReview(); }} className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-xl border border-border-default bg-surface p-4 text-text-main shadow-xl backdrop:bg-primary-navy/50 sm:p-6">
        {review && <>
          <h2 ref={titleRef} tabIndex={-1} id="topup-review-title" className="font-title text-lg font-bold text-primary-navy">{review.recovery ? "Kiểm tra yêu cầu đang chờ" : "Xác nhận nạp hộ"}</h2>
          <p className="mt-2 text-sm text-text-secondary">{review.recovery ? "Không thu tiền lần nữa. Hệ thống sẽ nhận cùng mã yêu cầu để xác nhận hoặc hoàn tất giao dịch trước." : "Hãy kiểm tra lại SmartID và số tiền mặt thực nhận trước khi cộng ví."}</p>
          <dl className="my-4 space-y-2 rounded-lg border border-border-default bg-surface-bg p-4 text-sm">
            <div><dt className="text-xs text-text-secondary">Bãi xe</dt><dd className="break-words font-semibold">{lotName}</dd></div>
            <div><dt className="text-xs text-text-secondary">SmartID đã nhập (chưa xác minh)</dt><dd className="break-all font-mono font-semibold text-primary-navy">{review.payload.recipientSmartId}</dd></div>
            <div><dt className="text-xs text-text-secondary">Số tiền cộng Ví chính</dt><dd className="font-mono text-lg font-bold text-primary-navy">{formatVnd(review.payload.amount)}</dd></div>
            {review.payload.note && <div><dt className="text-xs text-text-secondary">Ghi chú</dt><dd className="break-words">{review.payload.note}</dd></div>}
          </dl>
          <AlertBanner tone="warning">Chưa có bước tra cứu tên tài khoản trước giao dịch. Hãy đối chiếu SmartID với khách; hệ thống sẽ xác thực tài khoản khi gửi yêu cầu.</AlertBanner>
          <div className="mt-4 grid gap-2">
            <button type="button" disabled={submitting || !connected} onClick={confirmTopup} className="min-h-12 rounded-md bg-action-blue px-4 font-semibold text-white disabled:opacity-50">{submitting ? "Đang gửi yêu cầu..." : review.recovery ? "Gửi lại cùng yêu cầu" : "Đã thu tiền – Cộng ví"}</button>
            <button type="button" disabled={submitting} onClick={closeReview} className="min-h-11 rounded-md border border-border-strong px-4 font-semibold text-text-main disabled:opacity-50">Quay lại sửa</button>
          </div>
        </>}
      </dialog>
    </section>
  );
}
