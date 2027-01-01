"use client";

import { Download } from "lucide-react";
import { canExportOperationalReport, operationalReportCsv, type OperationalReport } from "../types/control-operational-report";

export function ControlOperationalReport({ report }: { report: OperationalReport }) {
  const available = canExportOperationalReport(report);
  const confirmedCount = report.sources.filter(source => source.confirmed).length;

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
    <section aria-label="Báo cáo vận hành hiện tại" className="space-y-3 rounded-lg border border-border-default bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-title text-section-title text-text-main">Báo cáo vận hành hiện tại</h2>
          <p className="mt-1 text-sm text-text-secondary">Ảnh chụp các nguồn đã tải theo quyền hiện tại, không phải báo cáo lịch sử hay tài chính.</p>
        </div>
        <button type="button" onClick={download} disabled={!available}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-md border border-border-strong px-4 py-2 text-sm font-semibold text-primary-navy hover:bg-surface-subtle disabled:opacity-50">
          <Download className="h-4 w-4" aria-hidden="true" /> Xuất báo cáo CSV
        </button>
      </div>
      <p role="status" className="text-sm font-semibold text-text-main">
        Đã xác nhận {confirmedCount}/{report.sources.length} nguồn. {available
          ? "Nguồn chưa xác nhận sẽ để trống số liệu trong tệp."
          : "Chưa có dữ liệu được phép xuất."}
      </p>
      <ul className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {report.sources.map(source => (
          <li key={source.key} className="min-w-0 rounded-md border border-border-default p-3">
            <p className="font-semibold text-text-main">{source.label}</p>
            <p className="mt-1 break-words text-sm text-text-secondary">{source.status}</p>
            <p className="mt-1 break-words text-xs text-text-secondary">{source.scope}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
