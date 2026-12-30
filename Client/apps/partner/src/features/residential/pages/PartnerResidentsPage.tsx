"use client";

// SRS Traceability: A44-A49 (Residential Rooms, Residents, Vehicles, Monthly Fees, Move-out)
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AlertBanner, StatusBadge, formatVnd } from "@smartpark/ui";
import { PartnerShell } from "@/components/PartnerShell";
import { usePartner } from "@/providers/PartnerContext";

interface RoomItem {
  billingId: string;
  room: string;
  resident: string;
  vehicles: string;
  plate: string;
  fee: number;
  paid: boolean;
}

const normalizeText = (value: string) =>
  value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/đ/g, "d").trim();
const normalizeCode = (value: string) => normalizeText(value).replace(/[^a-z0-9]/g, "");

export default function PartnerResidentsPage() {
  const { selectedLotId, currentUser, role, backendConnected } = usePartner();
  return (
    <PartnerResidentsWorkspace
      key={JSON.stringify([selectedLotId, currentUser?.userId, role, backendConnected])}
    />
  );
}

function PartnerResidentsWorkspace() {
  const { role, backendConnected, selectedLotId, liveResidents, loadState, reloadCurrentLot, createResidentLive, collectResidentFeeLive } = usePartner();
  const mappedResidents = useMemo<RoomItem[]>(() => liveResidents.map((r) => ({
    billingId: r.billingItemId,
    room: r.roomCode,
    resident: r.residentName,
    vehicles: `${r.plate} (${r.vehicleType === "CAR" ? "Ô tô" : r.vehicleType === "EBIKE" ? "Xe điện" : "Xe máy"})`,
    plate: r.plate,
    fee: r.monthlyFee,
    paid: r.paid,
  })), [liveResidents]);
  const [rooms, setRooms] = useState<RoomItem[]>(mappedResidents);
  const [roomsSource, setRoomsSource] = useState(liveResidents);
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [roomCode, setRoomCode] = useState("");
  const [residentName, setResidentName] = useState("");
  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState("MOTORBIKE");
  const [monthlyFee, setMonthlyFee] = useState("120000");

  useEffect(() => {
    if (!backendConnected) return;
    setRooms(mappedResidents);
    setRoomsSource(liveResidents);
  }, [backendConnected, liveResidents, mappedResidents]);

  // Never render the previous lot's cached rows, or treat a failed load as empty.
  // The provider is authoritative for per-list load state. Until the local
  // display copy catches up, use the incoming current list for this render.
  const listStatus = backendConnected && selectedLotId ? loadState.residents : "idle";
  const loadedRooms = useMemo(
    () => listStatus === "ready" ? (roomsSource === liveResidents ? rooms : mappedResidents) : [],
    [listStatus, roomsSource, liveResidents, rooms, mappedResidents]
  );
  const normalized = normalizeText(query);
  const code = normalizeCode(query);
  const filteredRooms = useMemo(() => loadedRooms.filter((r) =>
    !normalized ||
    normalizeText(r.resident).includes(normalized) ||
    normalizeText(r.room).includes(normalized) ||
    normalizeText(r.plate).includes(normalized) ||
    (code.length > 0 && (normalizeCode(r.room).includes(code) || normalizeCode(r.plate).includes(code)))
  ), [loadedRooms, normalized, code]);
  const listReady = listStatus === "ready";
  const verifiedEmpty = listStatus === "empty";
  const loading = listStatus === "loading";
  const canRetry = backendConnected && Boolean(selectedLotId) && !loading;

  async function collectFee(item: RoomItem) {
    setRooms((prev) => prev.map((r) => (r.room === item.room ? { ...r, paid: true } : r)));
    if (backendConnected && !item.billingId.startsWith("LOCAL-")) {
      const res = await collectResidentFeeLive(item.billingId);
      if (!res.ok) {
        setNotice({ tone: "error", text: res.message });
        return;
      }
      setNotice({
        tone: "success",
        text: `Đã ghi nhận thu phí gửi xe tháng 12/2026 cho phòng ${item.room}.`,
      });
      return;
    }
    setNotice({
      tone: "success",
      text: `Đã ghi nhận thu phí gửi xe tháng 12/2026 cho phòng ${item.room} và xuất biên nhận.`,
    });
  }

  async function handleAddResident(e: FormEvent) {
    e.preventDefault();
    if (role === "GUARD") {
      setNotice({ tone: "error", text: "Bảo vệ không có quyền thêm hộ cư dân mới." });
      return;
    }
    const feeNum = Number(monthlyFee);
    if (!roomCode.trim() || !residentName.trim() || !plate.trim() || !Number.isFinite(feeNum) || feeNum < 0) {
      setNotice({ tone: "error", text: "Vui lòng nhập đầy đủ mã phòng, tên cư dân, biển số và mức phí hợp lệ." });
      return;
    }
    if (backendConnected) {
      const res = await createResidentLive({
        roomCode: roomCode.trim(),
        residentName: residentName.trim(),
        plate: plate.trim(),
        vehicleType,
        monthlyFee: feeNum,
      });
      if (!res.ok) {
        setNotice({ tone: "error", text: res.message });
        return;
      }
      setRoomCode("");
      setResidentName("");
      setPlate("");
      setNotice({ tone: "success", text: res.message });
      return;
    }
    setRooms((prev) => [
      ...prev,
      {
        billingId: `LOCAL-${Date.now()}`,
        room: roomCode.trim().toUpperCase(),
        resident: residentName.trim(),
        vehicles: `${plate.trim().toUpperCase()} (${vehicleType === "CAR" ? "Ô tô" : "Xe máy"})`,
        plate: plate.trim().toUpperCase(),
        fee: feeNum,
        paid: false,
      },
    ]);
    setRoomCode("");
    setResidentName("");
    setPlate("");
    setNotice({ tone: "success", text: "Đã thêm hộ cư dân mới thành công." });
  }

  function feeStatus(r: RoomItem) {
    return <StatusBadge tone={r.paid ? "success" : "warning"}>{r.paid ? "Đã đóng phí" : "Chưa đóng"}</StatusBadge>;
  }

  function feeAction(r: RoomItem) {
    return r.paid ? (
      <span className="text-xs text-text-secondary">Đã ghi nhận</span>
    ) : (
      <button type="button" onClick={() => collectFee(r)}
        className="min-h-[44px] rounded-md bg-action-blue px-3 text-xs font-semibold text-white">
        Thu phí tháng
      </button>
    );
  }

  async function retryList() {
    if (!canRetry) return;
    try { await reloadCurrentLot(); }
    catch { setNotice({ tone: "error", text: "Không thể tải lại danh sách cư dân. Vui lòng thử lại." }); }
  }

  return (
    <PartnerShell title="Khách hàng, Cư dân & Quản lý Phòng">
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}
      <section aria-label="Danh sách cư dân" className="flex min-w-0 flex-col gap-3 rounded-lg border border-border-default bg-surface p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-title text-base font-semibold text-primary-navy">Danh sách cư dân tại bãi đang chọn</h2>
          <button type="button" disabled={!canRetry} onClick={() => void retryList()}
            className="min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-xs font-semibold text-primary-navy disabled:opacity-50">
            {loading ? "Đang tải lại…" : "Tải lại danh sách cư dân"}
          </button>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <input type="search" aria-label="Tìm phòng, cư dân hoặc biển số"
            placeholder="Tìm phòng, tên cư dân, biển số xe..."
            disabled={!listReady && !verifiedEmpty}
            className="min-h-[44px] min-w-0 w-full rounded-md border border-border-strong bg-surface px-3 text-sm disabled:opacity-60 sm:w-80"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {query ? <button type="button" onClick={() => setQuery("")}
            className="min-h-[44px] rounded-md border border-border-strong px-3 text-xs font-semibold text-primary-navy">
            Xóa tìm kiếm
          </button> : null}
        </div>
        {listReady ? (
          <p role="status" className="text-xs text-text-secondary">
            Hiển thị {filteredRooms.length}/{loadedRooms.length} bản ghi đã tải • phạm vi bãi đang chọn.
          </p>
        ) : null}
        {loading || listStatus === "idle" ? (
          <p role="status" className="rounded-lg bg-surface-bg p-4 text-sm text-text-secondary">
            {loading ? "Đang tải danh sách cư dân…" : "Chưa xác nhận danh sách cư dân của bãi đang chọn."}
          </p>
        ) : listStatus === "forbidden" ? (
          <p role="status" className="rounded-lg bg-surface-bg p-4 text-sm text-text-secondary">Tài khoản không được phép xem danh sách cư dân này.</p>
        ) : listStatus === "error" || listStatus === "skipped" ? (
          <div role="status" className="rounded-lg border border-border-default bg-surface-bg p-4 text-sm text-text-secondary">
            <p className="font-semibold text-text-main">Không thể tải danh sách cư dân</p>
            <p>Chưa xác nhận dữ liệu. Hãy tải lại danh sách.</p>
          </div>
        ) : verifiedEmpty ? (
          <p role="status" className="rounded-lg bg-surface-bg p-4 text-sm text-text-secondary">Danh sách cư dân đã tải và chưa có bản ghi</p>
        ) : !filteredRooms.length ? (
          <p role="status" className="rounded-lg bg-surface-bg p-4 text-sm text-text-secondary">Không tìm thấy bản ghi phù hợp</p>
        ) : (
          <>
            <ul className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:hidden">
              {filteredRooms.map((r) => (
                <li key={r.billingId} data-resident-row className="min-w-0 rounded-lg border border-border-default p-3">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-mono font-semibold text-primary-navy">{r.room}</p>
                      <p className="break-words text-sm font-medium">{r.resident}</p>
                    </div>
                    {feeStatus(r)}
                  </div>
                  <dl className="my-3 grid min-w-0 grid-cols-2 gap-2 text-xs">
                    <div className="min-w-0"><dt className="text-text-secondary">Xe đăng ký</dt><dd className="break-words font-mono">{r.vehicles}</dd></div>
                    <div className="min-w-0"><dt className="text-text-secondary">Phí tháng</dt><dd className="font-mono font-semibold tabular-nums">{formatVnd(r.fee)}</dd></div>
                  </dl>
                  <div className="flex justify-end">{feeAction(r)}</div>
                </li>
              ))}
            </ul>
            <div className="hidden min-w-0 overflow-x-auto xl:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border-default bg-surface-subtle text-label-md text-on-surface-subtle">
                    <th scope="col" className="px-4 py-3">Phòng / Căn hộ</th>
                    <th scope="col" className="px-4 py-3">Cư dân đại diện</th>
                    <th scope="col" className="px-4 py-3">Phương tiện đăng ký</th>
                    <th scope="col" className="px-4 py-3 text-right">Phí tháng</th>
                    <th scope="col" className="px-4 py-3">Trạng thái</th>
                    <th scope="col" className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {filteredRooms.map((r) => (
                    <tr key={r.billingId} data-resident-row className="hover:bg-surface-bg">
                      <td className="px-4 py-3 font-mono font-semibold text-primary-navy">{r.room}</td>
                      <td className="px-4 py-3 font-medium">{r.resident}</td>
                      <td className="px-4 py-3 font-mono text-xs">{r.vehicles}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatVnd(r.fee)}</td>
                      <td className="px-4 py-3">{feeStatus(r)}</td>
                      <td className="px-4 py-3 text-right">{feeAction(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <details className="rounded-lg border border-border-default bg-surface p-4">
        <summary className="mb-3 min-h-[44px] cursor-pointer font-title text-base font-semibold text-primary-navy">Đăng ký phòng &amp; xe cư dân mới</summary>
        <form onSubmit={handleAddResident} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Mã phòng</span>
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="VD: P.608"
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Tên cư dân</span>
            <input
              type="text"
              value={residentName}
              onChange={(e) => setResidentName(e.target.value)}
              placeholder="Nguyễn Văn A"
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Biển số xe</span>
            <input
              type="text"
              value={plate}
              onChange={(e) => setPlate(e.target.value)}
              placeholder="29H1-889.12"
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Loại xe</span>
            <select
              value={vehicleType}
              onChange={(e) => setVehicleType(e.target.value)}
              aria-label="Chọn loại xe cư dân"
              className="min-h-[44px] rounded-md border border-border-strong bg-surface px-3 text-sm"
            >
              <option value="MOTORBIKE">Xe máy</option>
              <option value="CAR">Ô tô</option>
              <option value="EBIKE">Xe điện</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="font-semibold">Phí tháng (₫)</span>
            <input
              type="number"
              value={monthlyFee}
              onChange={(e) => setMonthlyFee(e.target.value)}
              className="min-h-[44px] rounded-md border border-border-strong px-3 text-sm"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={role === "GUARD"}
              className="min-h-[44px] w-full rounded-md bg-primary-navy px-3 text-xs font-semibold text-white hover:bg-primary-navy/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Thêm cư dân
            </button>
          </div>
        </form>
      </details>

    </PartnerShell>
  );
}
