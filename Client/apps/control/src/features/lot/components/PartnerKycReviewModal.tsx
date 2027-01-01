"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { AlertBanner, StatusBadge, formatVnd, type LivePartnerKycProfile } from "@smartpark/ui";
import { useControlRole } from "@/providers/RoleContext";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

export interface PartnerKycReviewModalProps {
  lotId: string;
  isAdmin: boolean;
  onClose: () => void;
  onReviewed: (tone: "success" | "error", message: string) => void;
}

/**
 * Modal Thẩm định 5 tiêu chí KYC pháp lý & thực địa bãi xe (Zero-Trust Onboarding).
 * Bắt buộc SYS_ADMIN tích đủ 5/5 tiêu chí và ghi biên bản thẩm định >= 10 ký tự mới mở khóa nút Phê duyệt.
 */
export function PartnerKycReviewModal({
  lotId,
  isAdmin,
  onClose,
  onReviewed,
}: PartnerKycReviewModalProps) {
  const { backendConnected, fetchPartnerKycLive, reviewPartnerKycLive } = useControlRole();
  const [profile, setProfile] = useState<LivePartnerKycProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [identityVerified, setIdentityVerified] = useState(false);
  const [sitePermitVerified, setSitePermitVerified] = useState(false);
  const [fieldInspectionDone, setFieldInspectionDone] = useState(false);
  const [bankOwnerMatched, setBankOwnerMatched] = useState(false);
  const [liabilityContractSigned, setLiabilityContractSigned] = useState(false);
  const [reviewNotes, setReviewNotes] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void fetchPartnerKycLive(lotId).then((data) => {
      if (!active) return;
      setLoading(false);
      if (!data) {
        setError("Không tìm thấy hồ sơ xác minh pháp lý KYC của bãi xe này.");
        return;
      }
      setProfile(data);
      setIdentityVerified(data.checkIdentityVerified);
      setSitePermitVerified(data.checkSitePermitVerified);
      setFieldInspectionDone(data.checkFieldInspectionDone);
      setBankOwnerMatched(data.checkBankOwnerMatched);
      setLiabilityContractSigned(data.checkLiabilityContractSigned);
      setReviewNotes(data.reviewNotes ?? "");
    });
    return () => {
      active = false;
    };
  }, [lotId, fetchPartnerKycLive]);

  const allChecked =
    identityVerified &&
    sitePermitVerified &&
    fieldInspectionDone &&
    bankOwnerMatched &&
    liabilityContractSigned;

  async function handleDecision(decision: "APPROVED" | "REJECTED") {
    if (!isAdmin) {
      setError("Chỉ Quản trị hệ thống (SYS_ADMIN) mới có quyền thẩm định và phê duyệt KYC bãi xe.");
      return;
    }
    if (reviewNotes.trim().length < 10) {
      setError("Vui lòng ghi rõ biên bản / lý do thẩm định (tối thiểu 10 ký tự).");
      return;
    }
    if (decision === "APPROVED" && !allChecked) {
      setError("Phải xác minh và tích đủ cả 5/5 tiêu chí pháp lý & thực địa mới được phép phê duyệt kích hoạt bãi.");
      return;
    }
    setError(null);
    setSubmitting(true);
    const res = await reviewPartnerKycLive(lotId, {
      decision,
      identityVerified,
      sitePermitVerified,
      fieldInspectionDone,
      bankOwnerMatched,
      liabilityContractSigned,
      reviewNotes: reviewNotes.trim(),
    });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    onReviewed("success", res.message);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-text-main/50 p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-4 overflow-y-auto rounded-2xl border border-border-default bg-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-title text-card-title text-primary-navy">
              <ShieldCheck className="h-5 w-5 text-action-blue" aria-hidden="true" />
              <span>Hồ sơ Thẩm định Pháp lý &amp; Thực địa Bãi xe (Partner KYC)</span>
            </h2>
            <p className="mt-0.5 text-xs text-text-secondary">
              Kiểm duyệt chặt chẽ chủ bãi &amp; mặt bằng trước khi đưa vào hệ sinh thái xanh SmartPark
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-md p-1.5 text-text-secondary hover:bg-surface-bg"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-text-secondary">Đang tải hồ sơ KYC từ cơ sở dữ liệu...</p>
        ) : !profile ? (
          <AlertBanner tone="error">{error ?? "Không tải được hồ sơ KYC."}</AlertBanner>
        ) : (
          <>
            {error ? <AlertBanner tone="error">{error}</AlertBanner> : null}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-default bg-surface-bg p-3.5">
              <div>
                <div className="font-title text-base font-bold text-primary-navy">{profile.lotName}</div>
                <div className="text-xs text-text-secondary">{profile.address}</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge
                  tone={
                    profile.kycStatus === "APPROVED"
                      ? "success"
                      : profile.kycStatus === "PENDING"
                        ? "warning"
                        : "error"
                  }
                >
                  KYC: {profile.kycStatus}
                </StatusBadge>
                <StatusBadge tone={profile.lotStatus === "ACTIVE" ? "success" : "warning"}>
                  Bãi: {profile.lotStatus}
                </StatusBadge>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
              <div className="flex flex-col gap-1.5 rounded-xl border border-border-default p-3.5">
                <div className="font-bold text-primary-navy">1. Định danh pháp lý Chủ bãi</div>
                <div>Họ tên: <strong>{profile.ownerFullName}</strong></div>
                <div>Số CCCD (12 số): <strong className="font-mono text-primary-navy">{profile.nationalIdNumber}</strong></div>
                <div>Email / SĐT: <strong>{profile.ownerEmail} • {profile.ownerPhone}</strong></div>
                <div>MST / GPKD: <strong className="font-mono">{profile.businessLicenseNo ?? "Hộ cá thể / Không có"}</strong></div>
                <div>Giấy phép mặt bằng: <strong className="font-mono">{profile.sitePermitRef}</strong></div>
              </div>

              <div className="flex flex-col gap-1.5 rounded-xl border border-border-default p-3.5">
                <div className="font-bold text-primary-navy">2. Tài khoản Ngân hàng &amp; Hợp đồng Trách nhiệm</div>
                <div>Ngân hàng: <strong>{profile.bankName}</strong></div>
                <div>Số TK: <strong className="font-mono">{profile.bankAccountNumber}</strong></div>
                <div>Chủ tài khoản: <strong>{profile.bankAccountHolder}</strong></div>
                <div>Số Hợp đồng: <strong className="font-mono">{profile.contractNumber}</strong></div>
                <div>Tiền ký quỹ bảo lãnh: <strong className="text-emerald-700">{formatVnd(profile.securityDepositVnd)}</strong></div>
                <div>
                  Cam kết đền bù mất xe:{" "}
                  <strong className={profile.liabilityPledgeSigned ? "text-emerald-700" : "text-error"}>
                    {profile.liabilityPledgeSigned ? "Đã ký cam kết 100%" : "CHƯA KÝ"}
                  </strong>
                </div>
              </div>
            </div>

            {profile.evidenceNotes ? (
              <div className="rounded-lg border border-border-default bg-surface-bg p-3 text-xs">
                <strong>Chứng từ &amp; Ảnh thực địa đã nộp:</strong> {profile.evidenceNotes}
              </div>
            ) : null}

            <ParkingLotsMap
              lots={[
                {
                  id: profile.lotId,
                  name: profile.lotName,
                  address: profile.address,
                  latitude: profile.latitude,
                  longitude: profile.longitude,
                  status: profile.lotStatus,
                },
              ]}
              selectedLotId={profile.lotId}
              roleView="ADMIN"
              heightClass="h-[200px]"
              title={`Đối chiếu tọa độ thực địa (${profile.locationSource})`}
            />

            <div className="flex flex-col gap-2 rounded-xl border border-action-blue/30 bg-action-blue/5 p-4">
              <div className="flex items-center justify-between text-xs font-bold text-primary-navy">
                <span>Checklist Thẩm định Bắt buộc (Phải đạt 5/5 tiêu chí mới được kích hoạt)</span>
                <span className={allChecked ? "text-emerald-700" : "text-amber-700"}>
                  {[identityVerified, sitePermitVerified, fieldInspectionDone, bankOwnerMatched, liabilityContractSigned].filter(Boolean).length}/5 tiêu chí
                </span>
              </div>

              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={identityVerified}
                  onChange={(e) => setIdentityVerified(e.target.checked)}
                  className="h-4 w-4 accent-primary-navy"
                />
                <span>1. Đã đối chiếu CCCD bản gốc &amp; xác minh chủ bãi không có tiền sử gian lận / bãi bị khóa vi phạm.</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={sitePermitVerified}
                  onChange={(e) => setSitePermitVerified(e.target.checked)}
                  className="h-4 w-4 accent-primary-navy"
                />
                <span>2. Đã xác minh giấy tờ pháp lý mặt bằng / giấy phép trông giữ xe hợp lệ.</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={fieldInspectionDone}
                  onChange={(e) => setFieldInspectionDone(e.target.checked)}
                  className="h-4 w-4 accent-primary-navy"
                />
                <span>3. Đã kiểm tra thực địa đúng tọa độ Google Maps, xác nhận cổng bãi &amp; biển hiệu có thật.</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={bankOwnerMatched}
                  onChange={(e) => setBankOwnerMatched(e.target.checked)}
                  className="h-4 w-4 accent-primary-navy"
                />
                <span>4. Đã xác minh tài khoản ngân hàng chính chủ trùng khớp tên chủ bãi.</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={liabilityContractSigned}
                  onChange={(e) => setLiabilityContractSigned(e.target.checked)}
                  className="h-4 w-4 accent-primary-navy"
                />
                <span>5. Đã ký Hợp đồng trách nhiệm bảo quản xe &amp; đền bù 100% khi mất cắp (và hoàn tất ký quỹ bảo lãnh).</span>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-semibold">Biên bản / Ghi chú thẩm định của Quản trị viên (tối thiểu 10 ký tự) *</span>
              <textarea
                rows={3}
                disabled={!isAdmin}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                placeholder="Ghi rõ kết quả đối chiếu CCCD bản gốc, biên bản khảo sát thực địa và căn cứ phê duyệt / từ chối..."
                className="rounded-lg border border-border-strong bg-surface p-3 text-sm disabled:bg-surface-subtle"
              />
            </label>

            {profile.reviewedAt ? (
              <p className="text-[11px] text-text-secondary">
                Lần thẩm định gần nhất: {new Date(profile.reviewedAt).toLocaleString("vi-VN")} bởi{" "}
                <strong>{profile.reviewedByName ?? "Quản trị hệ thống"}</strong>.
              </p>
            ) : null}

            {isAdmin && backendConnected && !submitting && profile.lotId === lotId && (profile.lotStatus === "PENDING" || profile.lotStatus === "ACTIVE") ? (
              <div className="rounded-lg border border-border-default bg-surface-bg p-3 text-xs">
                <p className="font-semibold text-primary-navy">Bước tiếp theo: cấu hình vận hành bãi xe</p>
                <p className="mt-1 text-text-secondary">Chọn giao diện và khả năng theo thiết bị thực tế. Không có camera vẫn có thể dùng chế độ thủ công. Mở trang cấu hình không phê duyệt KYC và không lưu nội dung thẩm định đang nhập.</p>
                <Link href={`/lots?configureLot=${encodeURIComponent(lotId)}`} className="mt-2 inline-flex min-h-[42px] items-center rounded-md border border-border-strong bg-surface px-3 font-semibold text-primary-navy hover:bg-surface-subtle">Mở cấu hình vận hành bãi này</Link>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-default pt-3">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] rounded-lg border border-border-default px-4 text-xs font-semibold text-text-secondary"
              >
                Đóng
              </button>
              {isAdmin ? (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleDecision("REJECTED")}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-error px-4 text-xs font-semibold text-error hover:bg-error-bg disabled:opacity-60"
                  >
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                    <span>Từ chối &amp; Khóa bãi</span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !allChecked}
                    onClick={() => handleDecision("APPROVED")}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-emerald-600 px-5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{submitting ? "Đang lưu..." : "Phê duyệt 5/5 KYC & Kích hoạt bãi"}</span>
                  </button>
                </>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
