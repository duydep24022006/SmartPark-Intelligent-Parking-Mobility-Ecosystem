"use client";

import { useRef, useState } from "react";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { readGoStatistics, type GoStatistics, type StatisticsPeriod } from "../api/go-statistics";

type Loader = ReturnType<typeof useGo>["getStatisticsLive"];
type View = { owner: string; loader: Loader; period: StatisticsPeriod; state: "loading" | "error" | "ready"; report?: GoStatistics };
const periods = [["7D", "7 ngày"], ["30D", "30 ngày"], ["90D", "90 ngày"]] as const;
const localTime = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
const money = (value: string) => new Intl.NumberFormat("vi-VN").format(BigInt(value)) + " đ";

function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="min-w-0 rounded-lg bg-surface-bg p-3">
    <dt className="text-xs text-text-secondary">{label}</dt>
    <dd className="mt-1 break-words text-lg font-semibold text-text-main [overflow-wrap:anywhere]">{value}</dd>
  </div>;
}
export default function GoStatisticsPage() {
  const { backendConnected, userSmartId, getStatisticsLive } = useGo();
  const [period, setPeriod] = useState<StatisticsPeriod>("30D");
  const [view, setView] = useState<View | null>(null);
  const generation = useRef(0);
  const available = backendConnected && Boolean(userSmartId && userSmartId !== "—");
  const current = available && view?.owner === userSmartId && view.loader === getStatisticsLive && view.period === period ? view : null;

  async function load() {
    if (!available) return;
    const n = ++generation.current;
    const scope = { owner: userSmartId, loader: getStatisticsLive, period };
    setView({ ...scope, state: "loading" });
    try {
      const response = await getStatisticsLive(userSmartId, period);
      if (generation.current !== n) return;
      const report = response.ok ? readGoStatistics(response.data, period) : null;
      setView(report ? { ...scope, state: "ready", report } : { ...scope, state: "error" });
    } catch { if (generation.current === n) setView({ ...scope, state: "error" }); }
  }
  const report = current?.state === "ready" ? current.report : null;
  return <GoShell headerTitle="Thống kê của tôi" headerSubtitle="Hoạt động và biến động ví được hệ thống ghi nhận" backHref="/profile" showBottomNav={false}>
    <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
      <label className="flex flex-col gap-2 text-sm font-semibold">Khoảng thời gian
        <select value={period} onChange={e=>{generation.current++;setView(null);setPeriod(e.target.value as StatisticsPeriod);}}
          className="min-h-11 rounded-md border border-border-default bg-surface-bg px-3">
          {periods.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <p className="text-xs text-text-secondary">Khoảng thời gian tính theo giờ Việt Nam; mốc thời gian cụ thể hiển thị sau khi tải. Không dựa trên danh sách rút gọn ở trang chủ.</p>
      <button type="button" disabled={!available || current?.state==="loading"} onClick={load}
        className="min-h-11 rounded-lg bg-action-blue px-3 font-semibold text-on-action-blue disabled:opacity-50">
        {current?.state==="loading"?"Đang tải thống kê…":current?.state==="error"?"Thử lại":"Xem thống kê"}
      </button>
      <p role="status" aria-live="polite" className="text-sm text-text-secondary">
        {!available?"Chưa xác nhận tài khoản.":current?.state==="error"?"Không thể tải thống kê. Vui lòng thử lại.":
          current?.state==="loading"?"Đang lấy dữ liệu máy chủ.":report?
          `Từ ${localTime.format(new Date(report.from))} đến ${localTime.format(new Date(report.checkedAt))} (giờ Việt Nam).`:"Chưa tải thống kê."}
      </p>
    </section>
    {report && <>
      <section className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Hoạt động gửi xe</h2>
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Stat label="Lượt vào bãi ghi nhận" value={report.recordedEntries}/>
          <Stat label="Lượt ra bãi hoàn tất" value={report.completedExits}/>
        </dl>
        <p className="text-xs text-text-secondary">Theo giờ vào và giờ ra trong kỳ, không nhất thiết cùng một lượt. Không tính phiên hủy, ngoại lệ hoặc thời gian không hợp lệ.</p>
      </section>
      <section className="flex flex-col gap-2 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Đặt chỗ được tạo trong kỳ</h2>
        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Stat label="Chờ xác nhận" value={report.reservations.pending}/><Stat label="Đã xác nhận" value={report.reservations.confirmed}/>
          <Stat label="Đã check-in" value={report.reservations.checkedIn}/><Stat label="Đã hủy" value={report.reservations.cancelled}/>
          <Stat label="Hết hạn giữ chỗ" value={report.reservations.expired}/><Stat label="Không đến" value={report.reservations.noShow}/>
        </dl>
        <p className="text-xs text-text-secondary">Đặt chỗ đã xác nhận nhưng chưa check-in được tính là hết hạn khi đến hạn giữ chỗ. Số liệu tại thời điểm máy chủ kiểm tra, không xác nhận suất vẫn còn hiệu lực.</p>
      </section>
      <section className="flex flex-col gap-3 rounded-xl border border-border-default bg-surface p-4">
        <h2 className="font-title text-card-title">Biến động tài khoản ví</h2>
        {report.wallet ? <>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Stat label="Ví chính tăng" value={money(report.wallet.mainInVnd)}/><Stat label="Ví chính giảm" value={money(report.wallet.mainOutVnd)}/>
            <Stat label="Ví thưởng tăng" value={money(report.wallet.bonusInVnd)}/><Stat label="Ví thưởng giảm" value={money(report.wallet.bonusOutVnd)}/>
            <Stat label="Dư nợ trả sau tăng" value={money(report.wallet.creditIncreaseVnd)}/><Stat label="Dư nợ trả sau giảm" value={money(report.wallet.creditDecreaseVnd)}/>
          </dl>
          <p className="text-xs text-text-secondary">Các khoản tăng/giảm theo sổ ví có thể gồm nạp, trả nợ, hoàn tiền hoặc điều chỉnh. Không cộng các nhóm này với nhau; đây không phải tổng chi tiêu, không bao gồm giao dịch ngoài ví và không thay thế sao kê.</p>
        </> : <p className="text-sm text-text-secondary">Máy chủ chưa ghi nhận ví cho tài khoản này.</p>}
      </section>
    </>}
  </GoShell>;
}
