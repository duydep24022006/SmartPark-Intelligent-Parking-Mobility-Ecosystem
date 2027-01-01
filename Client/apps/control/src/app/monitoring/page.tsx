import { Suspense } from "react";
import ControlMonitoringPage from "@/features/monitoring/pages/ControlMonitoringPage";

export default function MonitoringPage() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-text-secondary">Đang tải dữ liệu giám sát…</p>}><ControlMonitoringPage /></Suspense>;
}
