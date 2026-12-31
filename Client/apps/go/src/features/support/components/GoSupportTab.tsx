"use client";

import { useState, type FormEvent } from "react";
import { MessageSquarePlus } from "lucide-react";
import { StatusBadge } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";

export function GoSupportTab({
  onNotice,
}: {
  onNotice: (notice: { tone: "success" | "error"; text: string }) => void;
}) {
  const { publicLots, tickets, ticketsStatus, reloadTickets, createTicketLive } = useGo();
  const [ticketLotId, setTicketLotId] = useState("");
  const [ticketSubject, setTicketSubject] = useState("");
  const [ticketMessage, setTicketMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleCreateTicket(e: FormEvent) {
    e.preventDefault();
    if (ticketSubject.trim().length < 4 || ticketMessage.trim().length < 5) {
      onNotice({ tone: "error", text: "Vui lòng nhập đầy đủ tiêu đề và nội dung yêu cầu hỗ trợ." });
      return;
    }
    setBusy(true);
    const res = await createTicketLive({
      lotId: ticketLotId || undefined,
      subject: ticketSubject.trim(),
      message: ticketMessage.trim(),
    });
    setBusy(false);
    if (res.ok) {
      setTicketSubject("");
      setTicketMessage("");
    }
    onNotice({ tone: res.ok ? "success" : "error", text: res.message });
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
      <div className="flex items-center gap-2">
        <MessageSquarePlus className="h-4 w-4 text-action-blue" aria-hidden="true" />
        <h2 className="font-title text-card-title">Gửi yêu cầu hỗ trợ & Khiếu nại</h2>
      </div>
      <form onSubmit={handleCreateTicket} className="flex flex-col gap-2">
        <select
          value={ticketLotId}
          onChange={(e) => setTicketLotId(e.target.value)}
          className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
        >
          <option value="">Hỗ trợ chung (toàn nền tảng SmartPark)</option>
          {publicLots.map((lot) => (
            <option key={lot.id} value={lot.id}>
              {lot.name}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={ticketSubject}
          onChange={(e) => setTicketSubject(e.target.value)}
          placeholder="Tiêu đề yêu cầu (VD: Kiểm tra phí gửi xe)..."
          className="min-h-[42px] rounded-lg border border-border-strong bg-surface px-3 text-sm"
        />
        <textarea
          rows={3}
          value={ticketMessage}
          onChange={(e) => setTicketMessage(e.target.value)}
          placeholder="Mô tả chi tiết vấn đề cần SmartPark hỗ trợ..."
          className="rounded-lg border border-border-strong bg-surface p-3 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white disabled:opacity-50"
        >
          Gửi yêu cầu tới SmartPark Control
        </button>
      </form>

      <div className="flex flex-col gap-2 border-t border-border-default pt-3">
        <div className="text-xs font-semibold text-primary-navy">
          Lịch sử yêu cầu của bạn{ticketsStatus === "ready" ? ` (${tickets.length})` : ""}
        </div>
        {ticketsStatus === "loading" ? (
          <p role="status" className="text-xs text-text-secondary">Đang tải danh sách yêu cầu hỗ trợ…</p>
        ) : ticketsStatus === "error" ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-xs text-error">
            <p>Không thể tải danh sách yêu cầu hỗ trợ. Vui lòng thử lại.</p>
            <button type="button" onClick={() => void reloadTickets()}
              className="min-h-11 rounded-lg border border-action-blue px-3 font-semibold text-action-blue focus-visible:ring-2 focus-visible:ring-action-blue">
              Tải lại danh sách yêu cầu hỗ trợ
            </button>
          </div>
        ) : ticketsStatus === "unauthorized" || ticketsStatus === "forbidden" ? (
          <p role="alert" className="text-xs text-error">
            {ticketsStatus === "unauthorized" ? "Chưa thể xác nhận danh sách yêu cầu trong phiên hiện tại." : "Bạn không có quyền xem danh sách yêu cầu hỗ trợ."}
          </p>
        ) : ticketsStatus !== "ready" ? (
          <p role="status" className="text-xs text-text-secondary">Chưa xác nhận dữ liệu yêu cầu hỗ trợ.</p>
        ) : tickets.length === 0 ? (
          <p role="status" className="text-xs text-text-secondary">Bạn chưa gửi yêu cầu hỗ trợ nào.</p>
        ) : (
          tickets.map((tk) => (
            <div key={tk.id} className="min-w-0 rounded-lg bg-surface-bg p-3 text-xs [overflow-wrap:anywhere]">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <strong className="min-w-0 max-w-full flex-1 text-primary-navy">{tk.subject}</strong>
                <div className="min-w-0 max-w-full [&>span]:max-w-full">
                  <StatusBadge tone={tk.status === "CLOSED" || tk.status === "RESOLVED" ? "success" : "warning"}>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{tk.status}</span>
                  </StatusBadge>
                </div>
              </div>
              <div className="mt-1 min-w-0 text-text-secondary">{tk.lotName}</div>
              {tk.latestMessage ? <p className="mt-1 min-w-0 text-text-main">{tk.latestMessage}</p> : null}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
