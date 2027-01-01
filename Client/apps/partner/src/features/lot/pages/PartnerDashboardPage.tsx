"use client";

// SRS Traceability: A01 (Partner Desktop Dashboard), A43 (Desktop Lite), A04 (Active Vehicles), A23 (Capacity)
import Link from "next/link";
import { useCallback, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle } from "lucide-react";
import { StatusBadge, formatVnd } from "@smartpark/ui";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";
import { useForegroundRead } from "@/hooks/useForegroundRead";
import { parseLotCapacity, lotRoleLabel } from "../types/lot-capacity-read";
import { formatPartnerFee, isPartnerSessionClosed } from "@/features/parking/types/session-state";

export default function PartnerDashboardPage() {
  const { dashboardView: mode, setDashboardView: setMode, currentLot, selectedLotId, currentUser, role, gateWorkspaceRevision, readLotCapacity, sessions, sessionsConfirmed, canActOnSession, backendConnected, offlineMode, offlineQueueCount, loadState, liveFinance, liveResidents } = usePartner();
  const [plateSearch, setPlateSearch] = useState("");
  const lotConfirmed = backendConnected && !offlineMode && loadState.lots === "ready" &&
    Boolean(selectedLotId) && currentLot.id === selectedLotId;
  const operatorId=currentUser?.userId??"";
  const capacityScope=lotConfirmed&&offlineQueueCount===0&&operatorId&&currentUser?.grants.some(g=>g.lotId===selectedLotId&&g.role===role)
    ?JSON.stringify([operatorId,selectedLotId,role,gateWorkspaceRevision]):null;
  const readCapacity=useCallback(async(signal:AbortSignal)=>{
    const response=await readLotCapacity(selectedLotId,role,operatorId,signal);
    return {status:response.status,data:response.ok?parseLotCapacity(response.data,selectedLotId):null};
  },[readLotCapacity,selectedLotId,role,operatorId]);
  const capacityRead=useForegroundRead(capacityScope,readCapacity);
  const capacity=capacityRead.data;
  const capacityConfirmed=capacityRead.status==="ready"&&capacity!==null;
  const finance = lotConfirmed && loadState.finance === "ready" && liveFinance?.lotId === currentLot.id
    ? liveFinance : null;
  const residentsConfirmed = lotConfirmed && (loadState.residents === "ready" || loadState.residents === "empty");
  const residents = residentsConfirmed ? liveResidents : [];
  const unpaidCount = residents.filter((resident) => !resident.paid).length;
  const unknown = (status: typeof loadState.finance, subject: string) => {
    if (!lotConfirmed) return `Chưa xác nhận ${subject} của bãi đang chọn.`;
    if (status === "loading") return `Đang tải ${subject}…`;
    if (status === "forbidden") return `Bạn không có quyền xem ${subject}.`;
    if (status === "error") return `Không thể tải ${subject}. Chưa xác nhận dữ liệu.`;
    return `Chưa xác nhận ${subject} của bãi đang chọn.`;
  };

  const available = capacity?.available;
  const activeSessions = sessionsConfirmed ? sessions.filter((s) => !isPartnerSessionClosed(s.state) && canActOnSession(s.id)) : [];
  const filteredLite = activeSessions.filter(
    (s) =>
      !plateSearch.trim() ||
      s.plate.toLowerCase().includes(plateSearch.trim().toLowerCase()) ||
      s.customer.toLowerCase().includes(plateSearch.trim().toLowerCase())
  );

  return (
    <PartnerShell
      title={`Điều hành bãi xe ${currentLot.name}`}
      actions={
        <div
          className="inline-flex gap-1 rounded-md border border-border-strong bg-surface p-1"
          role="group"
          aria-label="Chế độ hiển thị"
        >
          <button
            type="button"
            aria-pressed={mode === "full"}
            onClick={() => setMode("full")}
            className={`min-h-[40px] rounded-sm px-3 py-1 font-label text-label-sm ${
              mode === "full"
                ? "bg-primary-navy text-on-primary-navy"
                : "text-text-main hover:bg-surface-subtle"
            }`}
          >
            Chế độ đầy đủ
          </button>
          <button
            type="button"
            aria-pressed={mode === "lite"}
            onClick={() => setMode("lite")}
            className={`min-h-[40px] rounded-sm px-3 py-1 font-label text-label-sm ${
              mode === "lite"
                ? "bg-primary-navy text-on-primary-navy"
                : "text-text-main hover:bg-surface-subtle"
            }`}
          >
            Desktop Lite
          </button>
        </div>
      }
    >
      <section aria-label="Thông tin bãi đang làm việc" data-lot-identity className="rounded-lg border border-border-default bg-surface p-3">
        <h2 className="font-semibold text-primary-navy">Thông tin bãi đang làm việc</h2>
        <dl className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          {[
            ["Loại bãi", capacityConfirmed ? capacity?.lotType : null],
            ["Chế độ vận hành", capacityConfirmed ? capacity?.operatingMode : null],
            ["Quyền tại bãi", capacityConfirmed && capacityScope ? lotRoleLabel(role) : null],
          ].map(([name,value])=><div key={name} className="min-w-0 rounded-md bg-surface-subtle p-2">
            <dt className="text-text-secondary">{name}</dt>
            <dd className="break-words font-semibold text-text-main">{value??(capacityRead.status==="loading"?"Đang xác nhận":"Chưa xác nhận")}</dd>
          </div>)}
        </dl>
      </section>
      <div data-capacity-refresh className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-surface p-3 text-sm">
        <div className="min-w-0" role="status">
          <p className="font-semibold text-primary-navy">Sức chứa ghi nhận · tự cập nhật khoảng 30 giây khi đang mở</p>
          <p className="text-text-secondary">
            {capacityRead.status==="ready"&&capacityRead.receivedAt!==null
              ?`${capacityRead.refreshing?"Đang cập nhật · ":""}Lần tải thành công ${new Date(capacityRead.receivedAt).toLocaleTimeString("vi-VN")}`
              :capacityRead.status==="forbidden"?"Không có quyền đọc sức chứa."
              :capacityRead.status==="error"?"Không thể xác nhận sức chứa. Vui lòng tải lại."
              :capacityRead.status==="offline"?"Mất kết nối. Không hiển thị sức chứa cũ."
              :capacityRead.status==="paused"?"Tạm dừng đọc khi không xem trang."
              :capacityRead.status==="loading"?"Đang tải sức chứa…":"Chưa xác nhận phạm vi hoặc có lượt ghi tạm."}
          </p>
        </div>
        <button type="button" onClick={capacityRead.refresh}
          disabled={!capacityScope||capacityRead.refreshing||["offline","paused","loading"].includes(capacityRead.status)}
          className="inline-flex min-h-[44px] items-center rounded-md border border-border-strong px-3 font-semibold text-action-blue disabled:opacity-50">
          Tải lại sức chứa
        </button>
      </div>
      {!capacityConfirmed && <p role="status" className="rounded-lg border border-warning bg-warning-bg p-3 text-sm text-warning-text">
        {offlineQueueCount > 0 ? "Có lượt ghi tạm trong phiên; số xe đang đỗ và chỗ trống chưa được xác nhận hiện tại. Không tính lượt ghi tạm là xe đang gửi." : "Chưa xác nhận sức chứa và số xe hiện tại của bãi đang chọn."}
      </p>}
      {mode === "lite" ? (
        <section className="flex flex-col gap-5" aria-label="Không gian làm việc Desktop Lite">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Link
              href="/operations"
              className="flex min-h-[64px] items-center justify-center gap-3 rounded-xl bg-brand-yellow font-title text-section-title text-on-brand-yellow shadow-sm"
            >
              <ArrowDownCircle className="h-6 w-6" aria-hidden="true" />
              <span>XE VÀO NHANH</span>
            </Link>
            <Link
              href="/operations"
              className="flex min-h-[64px] items-center justify-center gap-3 rounded-xl bg-action-blue font-title text-section-title text-on-action-blue shadow-sm"
            >
              <ArrowUpCircle className="h-6 w-6" aria-hidden="true" />
              <span>XE RA &amp; THU PHÍ</span>
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
            <article className="rounded-lg border border-border-default bg-surface p-4">
              <span className="text-body-sm text-text-secondary">Xe đang gửi</span>
              <div className="mt-1 font-mono text-mono-lg text-action-blue tabular-nums">
                {capacityConfirmed ? `${capacity!.present} xe` : "—"}
              </div>
            </article>
            <article className="rounded-lg border border-border-default bg-surface p-4">
              <span className="text-body-sm text-text-secondary">Chỗ trống khả dụng</span>
              <div className="mt-1 font-mono text-mono-lg text-success tabular-nums">
                {capacityConfirmed ? `${available} / ${capacity!.capacity}` : "—"}
              </div>
            </article>
            <article className="rounded-lg border border-border-default bg-surface p-4">
              <span className="text-body-sm text-text-secondary">Doanh thu ghi nhận</span>
              <div className="mt-1 font-mono text-mono-lg text-text-main tabular-nums">
                {finance ? formatVnd(finance.parkingRevenueVnd + finance.residentRevenueVnd) : "—"}
              </div>
              {!finance && <p role="status" className="mt-1 text-xs text-text-secondary">{unknown(loadState.finance, "doanh thu")}</p>}
            </article>
            <article className="rounded-lg border border-border-default bg-surface p-4">
              <span className="text-body-sm text-text-secondary">Khoản phí cư dân chưa đóng</span>
              <div className="mt-1 font-label text-label-md text-text-main">
                {residentsConfirmed ? `${unpaidCount} bản ghi chưa đóng` : "—"}
              </div>
              {!residentsConfirmed && <p role="status" className="mt-1 text-xs text-text-secondary">{unknown(loadState.residents, "phí cư dân")}</p>}
            </article>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-title text-card-title">Tra cứu biển số nhanh</h2>
                <input
                  type="search"
                  aria-label="Tìm biển số xe trong bãi"
                  value={plateSearch}
                  onChange={(e) => setPlateSearch(e.target.value)}
                  placeholder="Nhập biển số..."
                  disabled={!sessionsConfirmed}
                  className="min-h-[40px] min-w-0 max-w-full rounded-md border border-border-strong bg-surface-bg px-3 text-body-sm disabled:opacity-60"
                />
              </div>
              {sessionsConfirmed && offlineQueueCount > 0 && <p className="text-xs text-warning-text">Chỉ tra cứu phiên đã được máy chủ xác nhận trong danh sách đã tải; không gồm lượt ghi tạm.</p>}
              {sessionsConfirmed && sessions.length >= 80 ? <p className="text-xs text-warning-text">Tra cứu trong tối đa 80 phiên gần đây đã tải; chưa xác nhận toàn bộ xe tại bãi.</p> : null}
              <div className="divide-y divide-border-default text-body-sm">
                {!sessionsConfirmed ? (
                  <p role="status" className="py-2 text-text-secondary">{unknown(loadState.sessions, "danh sách xe")}</p>
                ) : filteredLite.length === 0 ? (
                  <p role="status" className="py-2 text-text-secondary">
                    {plateSearch.trim() ? "Không tìm thấy xe phù hợp" : sessions.length >= 80 ? "Chưa tìm thấy xe đang gửi trong các phiên đã tải" : "Danh sách đã tải và chưa có xe đang gửi"}
                  </p>
                ) : filteredLite.map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <span className="font-mono font-semibold">{s.plate}</span> • {s.customer}
                    </div>
                    <span className="font-mono text-action-blue tabular-nums">{formatPartnerFee(s)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-card-title">Thu phí cư dân &amp; Quản lý phòng</h2>
                <Link href="/residents" className="text-label-sm text-action-blue hover:underline">
                  Mở chi tiết
                </Link>
              </div>
              <div className="divide-y divide-border-default text-body-sm">
                {!residentsConfirmed ? (
                  <p role="status" className="py-2 text-text-secondary">{unknown(loadState.residents, "danh sách cư dân")}</p>
                ) : residents.length === 0 ? (
                  <p role="status" className="py-2 text-text-secondary">Danh sách cư dân đã tải và chưa có bản ghi.</p>
                ) : residents.map((resident) => (
                  <div key={resident.billingItemId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div className="min-w-0 break-words">
                      <span className="font-medium">{resident.roomCode} • {resident.residentName}</span>
                      <div className="text-xs text-text-secondary">{resident.plate} • {formatVnd(resident.monthlyFee)}</div>
                    </div>
                    <StatusBadge tone={resident.paid ? "success" : "warning"}>
                      {resident.paid ? "Đã đóng" : "Chưa đóng"}
                    </StatusBadge>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      ) : (
        <div className="flex flex-col gap-6">
          {/* Capacity Breakdown Cards — Stitch V22 */}
          <section aria-label="Sức chứa bãi xe" className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-4">
            <article className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface p-5">
              <span className="text-body-sm text-text-secondary">Tổng sức chứa</span>
              <span className="font-mono text-mono-lg tabular-nums text-text-main">
                {capacityConfirmed ? `${capacity!.capacity} chỗ` : "—"}
              </span>
            </article>
            <article className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface p-5">
              <span className="text-body-sm text-text-secondary">{capacityConfirmed ? "Xe đang đỗ ghi nhận" : "Xe đang đỗ (chưa xác nhận)"}</span>
              <span className="font-mono text-mono-lg tabular-nums text-action-blue">
                {capacityConfirmed ? `${capacity!.present} xe` : "—"}
              </span>
            </article>
            <article className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface p-5">
              <span className="text-body-sm text-text-secondary">Đã đặt trước</span>
              <span className="font-mono text-mono-lg tabular-nums text-warning-text">
                {capacityConfirmed ? `${capacity!.held} chỗ` : "—"}
              </span>
            </article>
            <article className="flex flex-col gap-2 rounded-lg border border-border-default bg-surface p-5">
              <span className="text-body-sm text-text-secondary">Còn trống khả dụng</span>
              <span className="font-mono text-mono-lg tabular-nums text-success">{capacityConfirmed ? `${available} chỗ` : "—"}</span>
            </article>
          </section>

          {/* Active Vehicles Table — Stitch V22 */}
          <section className="overflow-hidden rounded-lg border border-border-default bg-surface">
            <div className="flex items-center justify-between gap-4 border-b border-border-default p-5">
              <h2 className="font-title text-section-title text-text-main">Xe đang gửi trong bãi</h2>
              <Link href="/operations" className="text-label-md text-action-blue hover:underline">
                Mở trung tâm vận hành
              </Link>
            </div>
            {sessionsConfirmed && offlineQueueCount > 0 && <p className="px-5 py-2 text-xs text-warning-text">Chỉ hiển thị phiên đã được máy chủ xác nhận trong danh sách đã tải; không gồm lượt ghi tạm.</p>}
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border-default bg-surface-subtle">
                    <th scope="col" className="px-4 py-3 font-label text-label-md text-on-surface-subtle">
                      Biển số
                    </th>
                    <th scope="col" className="px-4 py-3 font-label text-label-md text-on-surface-subtle">
                      Khách hàng / SmartID
                    </th>
                    <th scope="col" className="px-4 py-3 font-label text-label-md text-on-surface-subtle">
                      Giờ vào
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-label text-label-md text-on-surface-subtle">
                      Phí tạm tính
                    </th>
                    <th scope="col" className="px-4 py-3 font-label text-label-md text-on-surface-subtle">
                      Trạng thái
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {!sessionsConfirmed ? <tr><td colSpan={5} className="p-4 text-sm text-text-secondary" role="status">{unknown(loadState.sessions, "danh sách xe")}</td></tr> :
                    activeSessions.length === 0 ? <tr><td colSpan={5} className="p-4 text-sm text-text-secondary" role="status">{offlineQueueCount > 0 ? "Chưa có phiên xe được xác nhận trong danh sách đã tải; không tính lượt ghi tạm." : sessions.length >= 80 ? "Chưa thấy xe đang gửi trong các phiên đã tải." : "Danh sách đã tải và chưa có xe đang gửi."}</td></tr> :
                    activeSessions.map((s) => (
                    <tr key={s.id} className="hover:bg-surface-bg">
                      <td className="px-4 py-3 font-mono text-mono-md text-text-main">{s.plate}</td>
                      <td className="px-4 py-3 text-body-sm text-text-main">
                        {s.customer} • {s.smartId}
                      </td>
                      <td className="px-4 py-3 font-mono text-mono-md tabular-nums text-text-secondary">
                        {s.entryTime}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-mono-md tabular-nums text-text-main">
                        {formatPartnerFee(s)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge tone={s.pricingStatus === "PENDING_CALCULATION" ? "warning" : s.state === "PAID_PENDING_EXIT" ? "success" : "info"}>
                          {s.pricingStatus === "PENDING_CALCULATION" ? "Chờ tính phí" : s.state === "PAID_PENDING_EXIT" ? "Đã thanh toán (Chờ ra)" : "Đang gửi"}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </PartnerShell>
  );
}
