"use client";

// SRS Traceability: S03 (Partner KYC & Approval), S18-S20 (Partner 360, Strict Admin Onboarding & Suspend)
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { AlertBanner, StatusBadge, formatVnd } from "@smartpark/ui";
import { ControlShell } from "@/components/ControlShell";
import { useControlRole } from "@/providers/RoleContext";
import type { PartnerItem } from "@/lib/mock-data";

const CreatePartnerKycForm = dynamic(
  () => import("@/features/lot/components/CreatePartnerKycForm").then((mod) => mod.CreatePartnerKycForm),
  { ssr: false }
);

const PartnerKycReviewModal = dynamic(
  () => import("@/features/lot/components/PartnerKycReviewModal").then((mod) => mod.PartnerKycReviewModal),
  { ssr: false }
);

export default function ControlPartnersPage() {
  const { role, backendConnected, livePartners, updatePartnerStatusLive } = useControlRole();
  const [partners, setPartners] = useState<PartnerItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "PENDING_APPROVAL" | "SUSPENDED">("ALL");
  const [search, setSearch] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [reviewingLotId, setReviewingLotId] = useState<string | null>(null);
  const [confirmSuspendId, setConfirmSuspendId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!backendConnected) return;
    setPartners(
      livePartners.map((p) => ({
        id: p.lotId,
        name: p.name,
        ownerName: p.ownerName,
        lotType: p.lotType,
        operatingMode: p.operatingMode === "SEMI_AUTOMATED" ? "SEMI_AUTO" : p.operatingMode,
        status: p.status,
        lotsCount: p.lotsCount,
        monthlyRevenue: p.monthlyRevenue,
      }))
    );
  }, [backendConnected, livePartners]);

  const isAdmin = role === "SYS_ADMIN";

  async function reactivatePartner(id: string) {
    if (!isAdmin) {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được kích hoạt lại đối tác.",
      });
      return;
    }
    const res = await updatePartnerStatusLive(id, "ACTIVE");
    setFeedback({ tone: res.ok ? "success" : "error", text: res.message });
  }

  async function confirmSuspend() {
    if (!confirmSuspendId) return;
    if (!isAdmin) {
      setFeedback({
        tone: "error",
        text: "Không có quyền thực hiện: Chỉ Quản trị hệ thống mới được tạm ngưng đối tác.",
      });
      setConfirmSuspendId(null);
      return;
    }
    const targetId = confirmSuspendId;
    setConfirmSuspendId(null);
    const res = await updatePartnerStatusLive(targetId, "SUSPENDED");
    setFeedback({ tone: res.ok ? "success" : "error", text: res.message });
  }

  const q = search.trim().toLowerCase();
  const filtered = partners.filter((p) => {
    const matchStatus = statusFilter === "ALL" || p.status === statusFilter;
    const matchQ = !q || p.name.toLowerCase().includes(q) || p.ownerName.toLowerCase().includes(q);
    return matchStatus && matchQ;
  });

  return (
    <ControlShell
      title="Quản lý đối tác & Kiểm duyệt KYC bãi xe"
      subtitle="Chỉ Admin tiếp nhận hồ sơ — bắt buộc thẩm định đủ 5/5 tiêu chí pháp lý & thực địa trước khi kích hoạt bãi"
      actions={
        <button
          type="button"
          disabled={!isAdmin}
          onClick={() => setShowCreateForm((v) => !v)}
          className="min-h-[42px] rounded-lg bg-action-blue px-4 text-xs font-semibold text-white hover:bg-action-blue-hover disabled:opacity-50"
        >
          {showCreateForm ? "Đóng biểu mẫu" : "+ Tiếp nhận hồ sơ Bãi xe mới"}
        </button>
      }
    >
      {feedback ? <AlertBanner tone={feedback.tone}>{feedback.text}</AlertBanner> : null}
      {isAdmin && backendConnected ? <AlertBanner tone="info">Sau khi kiểm tra hồ sơ, chọn cấu hình giao diện và khả năng vận hành theo thiết bị thực tế của từng bãi. Bãi không có camera vẫn có thể vận hành thủ công; cấu hình không thay thế thẩm định KYC 5/5.</AlertBanner> : null}

      {showCreateForm && isAdmin ? (
        <CreatePartnerKycForm
          onSuccess={(message) => setFeedback({ tone: "success", text: message })}
          onError={(message) => setFeedback({ tone: "error", text: message })}
          onClose={() => setShowCreateForm(false)}
        />
      ) : null}

      <section className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["ALL", `Tất cả (${partners.length})`],
              ["ACTIVE", `Đang hoạt động (${partners.filter((p) => p.status === "ACTIVE").length})`],
              ["PENDING_APPROVAL", `Chờ thẩm định KYC (${partners.filter((p) => p.status === "PENDING_APPROVAL").length})`],
              ["SUSPENDED", `Tạm ngưng (${partners.filter((p) => p.status === "SUSPENDED").length})`],
            ] as const
          ).map(([code, label]) => (
            <button
              key={code}
              type="button"
              onClick={() => setStatusFilter(code)}
              className={`min-h-[40px] rounded-full px-4 text-xs font-semibold transition-colors ${
                statusFilter === code
                  ? "bg-primary-navy text-white"
                  : "border border-border-default bg-surface text-text-secondary hover:text-text-main"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Tìm theo tên bãi xe hoặc chủ bãi..."
          className="min-h-[40px] w-full max-w-xs rounded-lg border border-border-strong bg-surface px-3 text-sm"
        />
      </section>

      <section className="overflow-x-auto rounded-xl border border-border-default bg-surface">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-border-default bg-surface-subtle text-xs font-semibold text-on-surface-subtle">
              <th scope="col" className="px-4 py-3">Đối tác / Chủ bãi</th>
              <th scope="col" className="px-4 py-3">Loại bãi &amp; Vận hành</th>
              <th scope="col" className="px-4 py-3 text-right">Số bãi</th>
              <th scope="col" className="px-4 py-3 text-right">Doanh thu tháng</th>
              <th scope="col" className="px-4 py-3">Trạng thái</th>
              <th scope="col" className="px-4 py-3 text-right">Thao tác kiểm duyệt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border-default">
            {filtered.map((p) => (
              <tr key={p.id} className="hover:bg-surface-bg">
                <td className="px-4 py-3">
                  <div className="font-semibold text-text-main">{p.name}</div>
                  <div className="font-mono text-xs text-text-secondary">
                    {p.id.slice(0, 8).toUpperCase()} • {p.ownerName}
                  </div>
                </td>
                <td className="px-4 py-3 text-xs">
                  <div className="font-semibold">{p.lotType}</div>
                  <div className="text-text-secondary">{p.operatingMode}</div>
                </td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{p.lotsCount}</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">{formatVnd(p.monthlyRevenue)}</td>
                <td className="px-4 py-3">
                  <StatusBadge
                    tone={
                      p.status === "ACTIVE"
                        ? "success"
                        : p.status === "PENDING_APPROVAL"
                          ? "warning"
                          : "error"
                    }
                  >
                    {p.status === "ACTIVE"
                      ? "Đang hoạt động"
                      : p.status === "PENDING_APPROVAL"
                        ? "Chờ thẩm định KYC"
                        : "Tạm ngưng"}
                  </StatusBadge>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReviewingLotId(p.id)}
                      className={`inline-flex min-h-[38px] items-center gap-1 rounded-md px-3 py-1.5 text-xs font-semibold ${
                        p.status === "PENDING_APPROVAL"
                          ? "bg-action-blue text-white hover:bg-action-blue-hover"
                          : "border border-border-strong bg-surface text-primary-navy hover:bg-surface-subtle"
                      }`}
                    >
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{p.status === "PENDING_APPROVAL" ? "Thẩm định 5 tiêu chí KYC" : "Hồ sơ KYC"}</span>
                    </button>

                    {isAdmin && backendConnected && (p.status === "PENDING_APPROVAL" || p.status === "ACTIVE") ? (
                      <Link href={`/lots?configureLot=${encodeURIComponent(p.id)}`} className="min-h-[38px] inline-flex items-center rounded-md border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-primary-navy hover:bg-surface-subtle">Cấu hình vận hành</Link>
                    ) : null}

                    {p.status === "ACTIVE" ? (
                      <button
                        type="button"
                        onClick={() => setConfirmSuspendId(p.id)}
                        className="min-h-[38px] rounded-md border border-error px-3 py-1.5 text-xs font-semibold text-error hover:bg-error-bg"
                      >
                        Tạm ngưng
                      </button>
                    ) : p.status === "SUSPENDED" ? (
                      <button
                        type="button"
                        onClick={() => reactivatePartner(p.id)}
                        className="min-h-[38px] rounded-md border border-action-blue px-3 py-1.5 text-xs font-semibold text-action-blue hover:bg-primary-tint"
                      >
                        Kích hoạt lại
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {reviewingLotId ? (
        <PartnerKycReviewModal
          lotId={reviewingLotId}
          isAdmin={isAdmin}
          onClose={() => setReviewingLotId(null)}
          onReviewed={(tone, message) => setFeedback({ tone, text: message })}
        />
      ) : null}

      {confirmSuspendId ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-text-main/50 p-4"
        >
          <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border-default bg-surface p-6 shadow-lg">
            <h2 className="font-title text-card-title text-error">Xác nhận tạm ngưng khẩn cấp bãi xe</h2>
            <p className="text-sm text-text-secondary">
              Khi tạm ngưng, bãi xe sẽ lập tức bị ẩn khỏi bản đồ tài xế và khóa tiếp nhận xe mới vào cổng. Dữ liệu phiên đang gửi, công nợ và hồ sơ pháp lý KYC vẫn được bảo toàn.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmSuspendId(null)}
                className="min-h-[40px] rounded-md border border-border-default px-4 text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={confirmSuspend}
                className="min-h-[40px] rounded-md bg-error px-4 text-xs font-semibold text-white"
              >
                Xác nhận tạm ngưng
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </ControlShell>
  );
}
