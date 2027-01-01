"use client";

import { Activity, Building2, CheckCircle2, CircleAlert, Download, Files, ShieldCheck } from "lucide-react";
import { canExportOperationalReport, operationalReportCsv, type OperationalReport, type OperationalReportSource } from "../types/control-operational-report";

const number = (value: number) => value.toLocaleString("vi-VN");
const statusStyles = [
  { label: "Đang hoạt động", color: "#087F72" },
  { label: "Chờ phê duyệt", color: "#B77912" },
  { label: "Tạm ngưng", color: "#4967A5" },
  { label: "Đã đóng", color: "#717D90" },
  { label: "Trạng thái khác", color: "#7D5899" },
] as const;
const sourceValue = (source: OperationalReportSource | undefined, label: string, allowed: boolean): number | null => {
  const value = source?.metrics.find(metric => metric.label === label)?.value;
  return allowed && source?.confirmed && typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

function LotStatusDonut({ report, known }: { report: OperationalReport; known: boolean }) {
  const total = known ? report.lots.length : null;
  const counts = statusStyles.map(({ label, color }, index) => ({
    label, color, value: total === null ? null : report.lots.filter(lot => index === statusStyles.length - 1
      ? !statusStyles.slice(0, -1).some(status => status.label === lot.statusLabel)
      : lot.statusLabel === label).length,
  }));
  let offset = 0;
  return (
    <section aria-label="Cơ cấu trạng thái bãi xe" className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-5">
      <div>
        <h3 className="text-base font-semibold text-primary-navy">Cơ cấu trạng thái bãi xe</h3>
        <p className="mt-1 text-xs text-text-secondary">Theo danh sách đã tải, không phải trạng thái thiết bị trực tiếp.</p>
      </div>
      <div className="mt-4 grid min-w-0 items-center gap-4 sm:grid-cols-[minmax(0,170px)_minmax(0,1fr)]">
        <div className="mx-auto w-full max-w-[170px]">
          <svg aria-hidden="true" viewBox="0 0 180 180" className="block h-auto w-full">
            <circle cx="90" cy="90" r="65" fill="none" stroke="#E6EBF1" strokeWidth="22" />
            {total !== null && total > 0 && counts.map(item => {
              const share = (item.value ?? 0) / total * 100;
              const start = offset;
              offset += share;
              return share > 0 ? <circle key={item.label} cx="90" cy="90" r="65" fill="none" stroke={item.color} strokeWidth="22" pathLength="100"
                strokeDasharray={`${share} ${100 - share}`} strokeDashoffset={-start} transform="rotate(-90 90 90)" /> : null;
            })}
            <text x="90" y="85" textAnchor="middle" className="fill-primary-navy font-mono text-[30px] font-bold">{total === null ? "—" : number(total)}</text>
            <text x="90" y="105" textAnchor="middle" className="fill-text-secondary text-[11px]">{total === null ? "Chưa xác nhận" : "Bãi đã tải"}</text>
          </svg>
        </div>
        <table className="w-full text-left text-sm" aria-label="Số bãi theo trạng thái">
          <thead className="text-xs text-text-secondary">
            <tr><th scope="col" className="pb-2 font-medium">Trạng thái</th><th scope="col" className="pb-2 text-right font-medium">Số bãi</th></tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {counts.map(item => <tr key={item.label}>
              <th scope="row" className="py-2 pr-2 font-medium text-text-main">
                <span className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />{item.label}</span>
              </th>
              <td className="py-2 text-right font-mono font-semibold tabular-nums text-primary-navy">{item.value === null ? "—" : number(item.value)}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-text-secondary">
        {total === null ? "Chưa xác nhận danh sách bãi xe; không hiển thị tỷ lệ hoặc số liệu giả." : total === 0 ? "Danh sách đã xác nhận và chưa có bãi xe." : `Tổng ${number(total)} bãi trong phạm vi danh sách đã tải.`}
      </p>
    </section>
  );
}

export function ControlOperationalReport({ report }: { report: OperationalReport }) {
  const available = canExportOperationalReport(report);
  const confirmedCount = available ? report.sources.filter(source => source.confirmed).length : 0;
  const source = (key: OperationalReportSource["key"]) => report.sources.find(item => item.key === key);
  const lotsKnown = available && source("lots")?.confirmed === true;
  const cards = [
    { label: "Bãi đã tải", icon: Building2, value: sourceValue(source("lots"), "Bãi đã tải", available) },
    { label: "Phiên mở (đã tải)", icon: Activity, value: sourceValue(source("sessions"), "Phiên chưa kết thúc", available) },
    { label: "Hồ sơ đối tác chờ duyệt", icon: Files, value: sourceValue(source("partners"), "Hồ sơ chờ duyệt", available) },
    { label: "KYC phương tiện chờ xử lý", icon: ShieldCheck, value: sourceValue(source("vehicles"), "Hồ sơ chờ xử lý", available) },
  ];

  function download() {
    const exportedAt = new Date().toISOString();
    const csv = operationalReportCsv(report, exportedAt);
    if (!csv) return;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `smartpark-bao-cao-van-hanh-${exportedAt.slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-label="Báo cáo vận hành hiện tại" className="space-y-4 rounded-xl border border-border-default bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-action-blue">Thống kê vận hành</p>
          <h2 className="font-title text-section-title text-text-main">Báo cáo vận hành hiện tại</h2>
          <p className="mt-1 text-sm text-text-secondary">Ảnh chụp các nguồn đã tải theo quyền hiện tại, không phải báo cáo lịch sử hay tài chính.</p>
        </div>
        <button type="button" onClick={download} disabled={!available}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-action-blue px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action-blue disabled:opacity-50">
          <Download className="h-4 w-4" aria-hidden="true" /> Xuất báo cáo CSV
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map(({ label, icon: Icon, value }) => (
          <div key={label} className="flex min-w-0 flex-col items-start gap-2 rounded-xl border border-border-default bg-surface-bg p-3 sm:flex-row sm:gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface text-action-blue sm:h-10 sm:w-10"><Icon className="h-5 w-5" aria-hidden="true" /></span>
            <dl className="min-w-0 flex-1">
              <dt className="text-xs font-medium text-text-secondary">{label}</dt>
              <dd className="mt-1 break-words font-mono text-xl font-bold text-primary-navy">{value === null ? "—" : number(value)}</dd>
              {value === null && <dd className="text-xs text-text-secondary">Chưa xác nhận</dd>}
            </dl>
          </div>
        ))}
      </div>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <LotStatusDonut report={report} known={lotsKnown} />
        <section aria-label="Trạng thái nguồn dữ liệu" className="min-w-0 rounded-xl border border-border-default bg-surface p-4 sm:p-5">
          <h3 className="text-base font-semibold text-primary-navy">Trạng thái nguồn dữ liệu</h3>
          <p role="status" className="mt-1 text-sm font-semibold text-text-main">
            Đã xác nhận {confirmedCount}/{report.sources.length} nguồn. {available
              ? "Nguồn chưa xác nhận sẽ để trống số liệu trong tệp."
              : "Chưa có dữ liệu được phép xuất."}
          </p>
          <ul className="mt-3 divide-y divide-border-default">
            {report.sources.map(item => {
              const confirmed = available && item.confirmed;
              return (
                <li key={item.key} className="flex min-w-0 items-start gap-2 py-2.5">
                  {confirmed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-text" aria-hidden="true" />}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-text-main">{item.label}</p>
                    <p className="mt-0.5 break-words text-xs text-text-secondary">{item.scope}</p>
                  </div>
                  <p className="max-w-[45%] break-words text-right text-xs font-medium text-text-secondary">{item.status}</p>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </section>
  );
}
