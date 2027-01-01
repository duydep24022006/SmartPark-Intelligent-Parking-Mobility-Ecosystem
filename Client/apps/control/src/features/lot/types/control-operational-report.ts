export type OperationalReportSource = {
  key: "lots" | "sessions" | "partners" | "vehicles" | "monitoring";
  label: string;
  confirmed: boolean;
  status: string;
  scope: string;
  metrics: readonly { label: string; value: number | null }[];
};

export type OperationalReportLot = {
  name: string;
  sub: string;
  statusLabel: string;
  capacity: number;
  present: number;
  held: number;
  available: number;
};

export type OperationalReport = {
  role: string;
  sources: readonly OperationalReportSource[];
  lots: readonly OperationalReportLot[];
};

const allowedRoles = new Set(["SYS_ADMIN", "SYS_ACCOUNTANT", "SYS_SUPPORT"]);

export function canExportOperationalReport(report: OperationalReport): boolean {
  return allowedRoles.has(report.role) && report.sources.some(source => source.confirmed);
}

function csvCell(value: string | number): string {
  // Quoted CSV alone does not stop spreadsheet formulas in user-defined lot names.
  const text = typeof value === "string" && /^[\s\u0000-\u001f\ufeff]*[=+@\-]/.test(value)
    ? "'" + value : String(value);
  return '"' + text.replace(/"/g, '""') + '"';
}

function metric(value: number | null): string | number {
  return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : "";
}

/** A snapshot of already-authorized reads, not a historical or accounting report. */
export function operationalReportCsv(report: OperationalReport, exportedAt: string): string {
  if (!canExportOperationalReport(report)) return "";
  const rows: (string | number)[][] = [
    ["Loại", "Nguồn hoặc bãi xe", "Chỉ số", "Giá trị", "Tình trạng", "Phạm vi"],
    ["Thông tin", "SmartPark Control", "Thời điểm xuất (UTC)", exportedAt, "", "Không phải thời điểm chốt số liệu"],
    ["Thông tin", "SmartPark Control", "Vai trò đang sử dụng", report.role, "", "Dữ liệu đã tải, không phải báo cáo lịch sử"],
  ];
  for (const source of report.sources) {
    for (const item of source.metrics) {
      const value = source.confirmed ? metric(item.value) : "";
      rows.push(["Tổng hợp", source.label, item.label, value, value === "" && source.confirmed ? "Chưa xác nhận giá trị" : source.status, source.scope]);
    }
  }
  if (report.sources.find(source => source.key === "lots")?.confirmed) {
    for (const lot of report.lots) {
      const scope = `${lot.sub}; ${lot.statusLabel}`;
      for (const [label, value] of [["Sức chứa", lot.capacity], ["Đang đỗ", lot.present], ["Giữ chỗ", lot.held], ["Còn trống", lot.available]] as const) {
        const safe = metric(value);
        rows.push(["Chi tiết bãi", lot.name, label, safe, safe === "" ? "Chưa xác nhận giá trị" : "Đã xác nhận dữ liệu tải về", scope]);
      }
    }
  }
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
