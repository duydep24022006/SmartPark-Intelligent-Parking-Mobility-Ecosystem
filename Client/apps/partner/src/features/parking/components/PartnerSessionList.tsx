"use client";

import { useMemo, useState } from "react";
import { Image as ImageIcon, Search } from "lucide-react";
import { StatusBadge } from "@smartpark/ui";
import type { PartnerLoadStatus, PartnerSession } from "@/providers/PartnerContext";
import { formatPartnerFee, isPartnerSessionClosed } from "../types/session-state";

type Filter = "all" | "parking" | "paid" | "exited" | "cancelled";
type Props = {
  sessions: PartnerSession[];
  selectedSessionId: string;
  loadStatus: PartnerLoadStatus;
  confirmed: boolean;
  canActOnSession: (id: string) => boolean;
  onRetry: () => void;
  onSelect: (session: PartnerSession) => void;
  onEvidence: (session: PartnerSession) => void;
};
const filters: { key: Filter; label: string }[] = [
  { key: "all", label: "Tất cả" },
  { key: "parking", label: "Đang gửi" },
  { key: "paid", label: "Đã thu phí" },
  { key: "exited", label: "Đã ra bãi" },
  { key: "cancelled", label: "Đã hủy" },
];
function category(s: PartnerSession): Exclude<Filter, "all"> {
  if (s.state === "EXITED") return "exited";
  if (s.state === "CANCELLED") return "cancelled";
  if (s.state === "PAID_PENDING_EXIT") return "paid";
  return "parking";
}
function normalize(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/đ/g, "d");
}
function normalizedPlate(value: string) {
  return normalize(value).replace(/[^a-z0-9]/g, "");
}

function SessionStatus({ s }: { s: PartnerSession }) {
  if (s.pricingStatus === "PENDING_CALCULATION" && !isPartnerSessionClosed(s.state)) return <StatusBadge tone="warning">Chờ tính phí</StatusBadge>;
  switch (s.state) {
    case "EXITED": return <StatusBadge tone="neutral">Đã ra khỏi bãi</StatusBadge>;
    case "CANCELLED": return <StatusBadge tone="neutral">Đã hủy</StatusBadge>;
    case "PAID_PENDING_EXIT": return <StatusBadge tone="success">Đã thanh toán • Chờ ra</StatusBadge>;
    case "EXCEPTION": return <StatusBadge tone="warning">Ngoại lệ</StatusBadge>;
    case "AWAITING_PAYMENT": return <StatusBadge tone="warning">Chờ thanh toán</StatusBadge>;
    case "ENTRY_PENDING": return <StatusBadge tone="info">Chờ vào</StatusBadge>;
    case "EXIT_AUTHORIZED": return <StatusBadge tone="info">Được phép ra</StatusBadge>;
    default: return <StatusBadge tone="info">Đang gửi</StatusBadge>;
  }
}
function Plate({ s }: { s: PartnerSession }) {
  return <>
    <span className="block break-words font-mono text-sm font-bold text-primary-navy">{s.plate}</span>
    <span className="block text-xs text-text-secondary">#{s.id.slice(0, 8).toUpperCase()}</span>
    {s.theftLocked && <span className="mt-1 inline-block rounded bg-error-bg px-1.5 py-0.5 text-[11px] font-semibold text-error">Khóa chống trộm</span>}
  </>;
}
function Customer({ s }: { s: PartnerSession }) {
  return <>
    <span className="block break-words font-medium text-text-main">{s.customer}</span>
    <span className="block text-xs text-text-secondary">{s.requiresSmartPassQr ? "SmartPark Go" : "Khách vãng lai"}</span>
  </>;
}
function Actions({ s, onSelect, onEvidence, canActOnSession }: { s: PartnerSession } & Pick<Props, "onSelect" | "onEvidence" | "canActOnSession">) {
  return <div className="flex flex-wrap items-center justify-end gap-1">
    <button type="button" onClick={() => onEvidence(s)} title="Xem ảnh vào/ra" aria-label={`Xem ảnh vào/ra ${s.plate}`} aria-haspopup="dialog" className="inline-flex min-h-11 items-center justify-center gap-1 rounded-md border border-border-strong px-2 text-xs text-text-main hover:bg-surface-bg"><ImageIcon className="h-4 w-4" aria-hidden="true"/>Ảnh</button>
    {isPartnerSessionClosed(s.state) ? <span className="text-xs text-text-secondary">{s.state === "CANCELLED" ? "Phiên đã hủy" : "Phiên đã đóng"}</span> : <button type="button" disabled={!canActOnSession(s.id)} onClick={() => { if (canActOnSession(s.id)) onSelect(s); }} aria-haspopup="dialog" className="min-h-11 rounded-md bg-primary-navy px-3 text-xs font-semibold text-white hover:bg-primary-navy-hover disabled:opacity-50">{s.pricingStatus === "PENDING_CALCULATION" ? "Xem chi tiết" : "Xử lý ra cổng"}</button>}
  </div>;
}

export function PartnerSessionList({ sessions, selectedSessionId, loadStatus, confirmed, canActOnSession, onRetry, onSelect, onEvidence }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const counts = useMemo(() => {
    const result = { all: sessions.length, parking: 0, paid: 0, exited: 0, cancelled: 0 };
    sessions.forEach(s => result[category(s)]++);
    return result;
  }, [sessions]);
  const visible = useMemo(() => {
    const text = normalize(query.trim());
    const plate = normalizedPlate(query);
    return sessions.filter(s =>
      (filter === "all" || category(s) === filter) &&
      (!text || normalize(s.customer).includes(text) || (plate && normalizedPlate(s.plate).includes(plate)))
    );
  }, [sessions, filter, query]);
  const unavailable = loadStatus === "forbidden" ? "Bạn không có quyền xem danh sách xe." :
    loadStatus === "loading" ? "Đang tải danh sách xe…" : loadStatus === "error" ?
      "Không thể tải danh sách xe. Chưa xác nhận dữ liệu." : "Chưa xác nhận danh sách xe của bãi.";
  return (
    <section data-session-list className="w-full min-w-0 shrink-0 rounded-xl border border-border-default bg-surface" aria-labelledby="session-list-title">
      <div className="border-b border-border-default px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 id="session-list-title" className="font-title text-base font-bold text-primary-navy">Danh sách xe &amp; khách hàng</h2>
            <p aria-live="polite" className="text-xs text-text-secondary">{confirmed ? <>Hiển thị {visible.length}/{sessions.length} phiên đã tải • Chọn xe để xác thực ra cổng</> : "Chưa xác nhận số phiên."}</p>
          </div>
          <label className="flex min-h-11 w-full items-center gap-2 rounded-md border border-border-strong bg-surface px-3 sm:w-auto sm:min-w-[250px] focus-within:ring-2 focus-within:ring-action-blue">
            <Search className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" /><span className="sr-only">Tìm biển số hoặc khách hàng</span>
            <input type="search" disabled={!confirmed} placeholder="Tìm biển số, khách hàng..." value={query} onChange={event => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Lọc trạng thái phiên">
          {filters.map(item => <button key={item.key} type="button" aria-pressed={filter === item.key} disabled={!confirmed} onClick={() => setFilter(item.key)} className={`inline-flex min-h-11 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold ${filter === item.key ? "border-primary-navy bg-primary-navy text-white" : "border-border-default bg-surface-bg text-text-main"}`}>{item.label} <span className="font-mono tabular-nums">{confirmed ? counts[item.key] : "—"}</span></button>)}
        </div>
      </div>
      {confirmed && sessions.length >= 80 ? <p role="status" className="px-3 pt-3 text-xs text-warning-text sm:px-4">Đã tải tối đa 80 phiên gần đây. Tìm và lọc trong các phiên đã tải, chưa xác nhận toàn bộ xe tại bãi.</p> : null}
      {!confirmed ? <div className="flex flex-wrap items-center justify-center gap-3 p-6 text-sm text-text-secondary">
        <p role="status">{unavailable}</p>
        {loadStatus !== "loading" && loadStatus !== "idle" ? <button type="button" onClick={onRetry} className="min-h-11 rounded-md border border-border-strong px-3 font-semibold text-primary-navy">Tải lại danh sách xe</button> : null}
      </div> : visible.length === 0 ? <p className="p-6 text-center text-sm text-text-secondary">{sessions.length ? sessions.length >= 80 ? "Không tìm thấy phiên phù hợp trong dữ liệu đã tải." : "Không tìm thấy phiên phù hợp." : "Chưa có phiên xe tại bãi."}</p> : <>
        <table className="hidden w-full table-fixed border-collapse text-left text-sm min-[1280px]:table">
          <thead className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle"><tr>
            <th scope="col" className="w-[18%] px-3 py-2">Biển số / Phiên</th>
            <th scope="col" className="w-[21%] px-3 py-2">Khách hàng</th>
            <th scope="col" className="w-[14%] px-3 py-2">Giờ vào</th>
            <th scope="col" className="w-[12%] px-3 py-2 text-right">Phí gửi xe</th>
            <th scope="col" className="w-[17%] px-3 py-2">Trạng thái</th>
            <th scope="col" className="w-[18%] px-3 py-2 text-right">Thao tác</th>
          </tr></thead>
          <tbody className="divide-y divide-border-default">{visible.map(s => <tr data-session-row key={s.id} className={`hover:bg-surface-bg ${selectedSessionId === s.id ? "bg-primary-tint/30" : ""}`}>
            <td className="px-3 py-2 align-middle"><Plate s={s} /></td>
            <td className="px-3 py-2 align-middle"><Customer s={s} /></td>
            <td className="break-words px-3 py-2 align-middle text-xs text-text-secondary">{s.entryTime}</td>
            <td className="break-words px-3 py-2 text-right font-mono text-sm tabular-nums">{formatPartnerFee(s)}</td>
            <td className="px-3 py-2"><SessionStatus s={s} /></td>
            <td className="px-3 py-2 text-right"><Actions s={s} onSelect={onSelect} onEvidence={onEvidence} canActOnSession={canActOnSession} /></td>
          </tr>)}</tbody>
        </table>
        <ul className="grid grid-cols-1 gap-2 p-2 sm:grid-cols-2 min-[1280px]:hidden">{visible.map(s => (
          <li data-session-row key={s.id} className={`min-w-0 rounded-lg border border-border-default p-3 ${selectedSessionId === s.id ? "bg-primary-tint/30" : "bg-surface"}`}>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2"><div className="min-w-0"><Plate s={s} /></div><SessionStatus s={s} /></div>
            <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2"><div className="min-w-0 text-sm"><Customer s={s} /></div><span className="font-mono text-sm font-semibold tabular-nums">{formatPartnerFee(s)}</span></div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1"><span className="text-xs text-text-secondary">Vào: {s.entryTime}</span><Actions s={s} onSelect={onSelect} onEvidence={onEvidence} canActOnSession={canActOnSession} /></div>
          </li>
        ))}</ul>
      </>}
    </section>
  );
}
