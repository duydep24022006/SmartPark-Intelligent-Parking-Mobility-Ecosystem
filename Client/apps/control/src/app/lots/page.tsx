import { Suspense } from "react";
import ControlLotsPage from "@/features/lot/pages/ControlLotsPage";

export default function LotsPage() {
  return <Suspense fallback={<p role="status" className="p-4 text-sm text-text-secondary">Đang tải danh sách bãi xe…</p>}><ControlLotsPage /></Suspense>;
}
