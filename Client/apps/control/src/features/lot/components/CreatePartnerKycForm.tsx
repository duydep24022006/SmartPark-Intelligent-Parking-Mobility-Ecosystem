"use client";

import dynamic from "next/dynamic";
import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import {
  LocationCoordinatePicker,
  validCoordinates,
  type LotLocationSource,
} from "@smartpark/ui";
import { useControlRole } from "@/providers/RoleContext";

const ParkingLotsMap = dynamic(
  () => import("@smartpark/ui").then((mod) => mod.ParkingLotsMap),
  { ssr: false }
);

export interface CreatePartnerKycFormProps {
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onClose: () => void;
}

/**
 * Form khởi tạo hồ sơ đối tác & bãi xe mới (CHỈ dành cho SYS_ADMIN).
 * Bắt buộc đầy đủ định vị Google Maps + Hồ sơ xác minh pháp lý KYC & Cam kết trách nhiệm bảo quản xe.
 * Hồ sơ sau khi lưu luôn ở trạng thái PENDING để qua bước Thẩm định 5 tiêu chí trước khi kích hoạt.
 */
export function CreatePartnerKycForm({ onSuccess, onError, onClose }: CreatePartnerKycFormProps) {
  const { createPartnerLotLive } = useControlRole();

  const [lotName, setLotName] = useState("");
  const [address, setAddress] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [locationSource, setLocationSource] = useState<LotLocationSource>("GPS");
  const [ownerFullName, setOwnerFullName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [lotType, setLotType] = useState("COMMERCIAL");
  const [operatingMode, setOperatingMode] = useState("MANUAL");
  const [environment, setEnvironment] = useState("OUTDOOR");
  const [motorbikeCapacity, setMotorbikeCapacity] = useState("80");
  const [carCapacity, setCarCapacity] = useState("20");

  // Hồ sơ xác minh pháp lý KYC bắt buộc
  const [nationalIdNumber, setNationalIdNumber] = useState("");
  const [businessLicenseNo, setBusinessLicenseNo] = useState("");
  const [sitePermitRef, setSitePermitRef] = useState("");
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountHolder, setBankAccountHolder] = useState("");
  const [contractNumber, setContractNumber] = useState("");
  const [securityDepositVnd, setSecurityDepositVnd] = useState("10000000");
  const [liabilityPledgeSigned, setLiabilityPledgeSigned] = useState(false);
  const [evidenceNotes, setEvidenceNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const parsedLat = Number(latitude);
    const parsedLng = Number(longitude);
    if (!latitude.trim() || !longitude.trim() || !validCoordinates(parsedLat, parsedLng)) {
      onError("Vui lòng chọn '1. Định vị hiện tại (GPS)' hoặc '2. Tọa độ / Link Google Maps' trước khi lưu.");
      return;
    }
    if (!/^\d{12}$/.test(nationalIdNumber.trim())) {
      onError("Số CCCD chủ bãi bắt buộc gồm đúng 12 chữ số.");
      return;
    }
    if (!sitePermitRef.trim() || !bankName.trim() || !bankAccountNumber.trim() || !bankAccountHolder.trim() || !contractNumber.trim()) {
      onError("Vui lòng điền đủ Giấy phép mặt bằng, Tài khoản ngân hàng chính chủ và Số Hợp đồng trách nhiệm.");
      return;
    }
    if (!liabilityPledgeSigned) {
      onError("Bắt buộc xác nhận chủ bãi đã ký Cam kết trách nhiệm pháp lý & đền bù 100% nếu mất xe.");
      return;
    }

    const deposit = Number(securityDepositVnd);
    if (!Number.isSafeInteger(deposit) || deposit < 0 || deposit > 10_000_000_000) {
      onError("Tiền ký quỹ phải là số nguyên từ 0 đến 10 tỷ VND.");
      return;
    }

    setSubmitting(true);
    const res = await createPartnerLotLive({
      lotName: lotName.trim(),
      address: address.trim(),
      latitude: parsedLat,
      longitude: parsedLng,
      locationSource,
      ownerFullName: ownerFullName.trim(),
      ownerEmail: ownerEmail.trim(),
      ownerPhone: ownerPhone.trim(),
      lotType,
      operatingMode,
      environment,
      motorbikeCapacity: Number(motorbikeCapacity) || 0,
      carCapacity: Number(carCapacity) || 0,
      nationalIdNumber: nationalIdNumber.trim(),
      businessLicenseNo: businessLicenseNo.trim() || undefined,
      sitePermitRef: sitePermitRef.trim(),
      bankName: bankName.trim(),
      bankAccountNumber: bankAccountNumber.trim(),
      bankAccountHolder: bankAccountHolder.trim(),
      contractNumber: contractNumber.trim(),
      securityDepositVnd: deposit,
      liabilityPledgeSigned,
      evidenceNotes: evidenceNotes.trim() || undefined,
    });
    setSubmitting(false);

    if (res.ok) {
      onSuccess(res.message);
      onClose();
    } else {
      onError(res.message);
    }
  }

  return (
    <section className="rounded-xl border border-action-blue/40 bg-surface p-5 shadow-sm">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-title text-card-title text-primary-navy">
            <ShieldCheck className="h-5 w-5 text-action-blue" aria-hidden="true" />
            <span>Tiếp nhận hồ sơ Đối tác &amp; Bãi xe mới (Chế độ Kiểm duyệt Nghiêm ngặt)</span>
          </h2>
          <p className="mt-1 text-xs text-text-secondary">
            Chỉ Quản trị viên hệ thống mới được khởi tạo hồ sơ. Bãi xe mới lưu vào cơ sở dữ liệu ở trạng thái{" "}
            <strong className="text-amber-700">CHỜ THẨM ĐỊNH KYC</strong> — bị khóa nhận xe cho tới khi hoàn tất thẩm định 5 tiêu chí.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-border-default px-3 py-1.5 text-xs font-semibold text-text-secondary hover:bg-surface-bg"
        >
          Đóng
        </button>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
        <div className="text-xs font-bold uppercase tracking-wide text-primary-navy lg:col-span-3">
          Phần 1 — Thông tin bãi xe &amp; Tài khoản Chủ bãi
        </div>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Tên bãi xe *</span>
          <input
            type="text"
            required
            value={lotName}
            onChange={(e) => setLotName(e.target.value)}
            placeholder="SmartPark Mỹ Đình"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Loại hình bãi</span>
          <select
            value={lotType}
            onChange={(e) => setLotType(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm"
          >
            <option value="COMMERCIAL">Thương mại</option>
            <option value="HOUSEHOLD">Hộ gia đình</option>
            <option value="MINI_APARTMENT">Chung cư mini</option>
            <option value="RESIDENTIAL">Chung cư / Cư dân</option>
            <option value="OFFICE">Văn phòng</option>
            <option value="PUBLIC">Công cộng</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Chế độ vận hành</span>
          <select
            value={operatingMode}
            onChange={(e) => setOperatingMode(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm"
          >
            <option value="MANUAL">Thủ công</option>
            <option value="SEMI_AUTOMATED">Bán tự động</option>
            <option value="AUTOMATED">Tự động</option>
          </select>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Họ tên chủ bãi *</span>
          <input
            type="text"
            required
            value={ownerFullName}
            onChange={(e) => setOwnerFullName(e.target.value)}
            placeholder="Nguyễn Văn Minh"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Email chủ bãi *</span>
          <input
            type="email"
            required
            value={ownerEmail}
            onChange={(e) => setOwnerEmail(e.target.value)}
            placeholder="owner.new@smartpark.local"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Số điện thoại *</span>
          <input
            type="text"
            required
            value={ownerPhone}
            onChange={(e) => setOwnerPhone(e.target.value)}
            placeholder="0912345678"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Môi trường bãi</span>
          <select
            value={environment}
            onChange={(e) => setEnvironment(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong bg-surface px-3 text-sm"
          >
            <option value="OUTDOOR">Ngoài trời</option>
            <option value="INDOOR">Trong nhà / Hầm</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Sức chứa xe máy *</span>
          <input
            type="number"
            min={0}
            value={motorbikeCapacity}
            onChange={(e) => setMotorbikeCapacity(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Sức chứa ô tô</span>
          <input
            type="number"
            min={0}
            value={carCapacity}
            onChange={(e) => setCarCapacity(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>

        <div className="mt-2 border-t border-border-default pt-3 text-xs font-bold uppercase tracking-wide text-primary-navy lg:col-span-3">
          Phần 2 — Định vị bản đồ (Bắt buộc bằng Tọa độ thực tế, Link Google Maps hoặc chấm bản đồ)
        </div>

        <div className="flex flex-col gap-2 lg:col-span-3">
          <LocationCoordinatePicker
            address={address}
            latitude={latitude}
            longitude={longitude}
            allowCurrentGps={false}
            onChange={({ address: nextAddr, latitude: nextLat, longitude: nextLng, locationSource: nextSrc }) => {
              setAddress(nextAddr);
              setLatitude(nextLat);
              setLongitude(nextLng);
              setLocationSource(nextSrc);
            }}
          />
          <ParkingLotsMap
            lots={
              latitude.trim() && longitude.trim() && Number.isFinite(Number(latitude)) && Number.isFinite(Number(longitude))
                ? [
                    {
                      id: "new-lot-preview",
                      name: lotName.trim() || "Vị trí bãi xe mới",
                      address: address.trim() || `Tọa độ Google Maps (${latitude}, ${longitude})`,
                      latitude: Number(latitude),
                      longitude: Number(longitude),
                      motorbikeCapacity: Number(motorbikeCapacity) || 0,
                      motorbikeAvailable: Number(motorbikeCapacity) || 0,
                      carCapacity: Number(carCapacity) || 0,
                      carAvailable: Number(carCapacity) || 0,
                    },
                  ]
                : []
            }
            selectedLotId="new-lot-preview"
            roleView="ADMIN"
            pickerMode
            onPickLocation={(lat, lng) => {
              setLatitude(lat.toFixed(6));
              setLongitude(lng.toFixed(6));
              setLocationSource("COORDINATE");
            }}
            heightClass="h-[200px]"
            title="Xem trước tọa độ thực địa bãi xe mới"
          />
        </div>

        <div className="mt-2 border-t border-border-default pt-3 text-xs font-bold uppercase tracking-wide text-primary-navy lg:col-span-3">
          Phần 3 — Hồ sơ Xác minh Pháp lý (Partner KYC) &amp; Cam kết Trách nhiệm Chống Mất Xe
        </div>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Số CCCD chủ bãi (12 chữ số) *</span>
          <input
            type="text"
            required
            maxLength={12}
            value={nationalIdNumber}
            onChange={(e) => setNationalIdNumber(e.target.value.replace(/\D/g, ""))}
            placeholder="001090123456"
            className="min-h-[40px] rounded-md border border-border-strong px-3 font-mono text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Mã số thuế / Giấy phép KD (nếu là tổ chức)</span>
          <input
            type="text"
            value={businessLicenseNo}
            onChange={(e) => setBusinessLicenseNo(e.target.value)}
            placeholder="MST-0109876543"
            className="min-h-[40px] rounded-md border border-border-strong px-3 font-mono text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Giấy phép trông giữ xe / HĐ thuê mặt bằng *</span>
          <input
            type="text"
            required
            value={sitePermitRef}
            onChange={(e) => setSitePermitRef(e.target.value)}
            placeholder="GP-TRONGXE-2026-0088"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Ngân hàng chính chủ *</span>
          <input
            type="text"
            required
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="Vietcombank / Techcombank..."
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Số tài khoản ngân hàng *</span>
          <input
            type="text"
            required
            value={bankAccountNumber}
            onChange={(e) => setBankAccountNumber(e.target.value)}
            placeholder="102888999000"
            className="min-h-[40px] rounded-md border border-border-strong px-3 font-mono text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Tên chủ tài khoản (khớp tên chủ bãi) *</span>
          <input
            type="text"
            required
            value={bankAccountHolder}
            onChange={(e) => setBankAccountHolder(e.target.value)}
            placeholder="NGUYEN VAN MINH"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Số Hợp đồng cam kết trách nhiệm *</span>
          <input
            type="text"
            required
            value={contractNumber}
            onChange={(e) => setContractNumber(e.target.value)}
            placeholder="HD-SP-2026-099"
            className="min-h-[40px] rounded-md border border-border-strong px-3 font-mono text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Tiền ký quỹ bảo lãnh trách nhiệm (VND)</span>
          <input
            type="number"
            min={0}
            step={1}
            max={10_000_000_000}
            value={securityDepositVnd}
            onChange={(e) => setSecurityDepositVnd(e.target.value)}
            className="min-h-[40px] rounded-md border border-border-strong px-3 font-mono text-sm"
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="font-semibold">Mã hồ sơ ảnh CCCD &amp; Ảnh cổng bãi thực địa</span>
          <input
            type="text"
            value={evidenceNotes}
            onChange={(e) => setEvidenceNotes(e.target.value)}
            placeholder="Đã đối chiếu CCCD gốc + 4 ảnh cổng bãi thực tế"
            className="min-h-[40px] rounded-md border border-border-strong px-3 text-sm"
          />
        </label>

        <label className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50/70 p-3 text-xs text-amber-950 lg:col-span-3">
          <input
            type="checkbox"
            checked={liabilityPledgeSigned}
            onChange={(e) => setLiabilityPledgeSigned(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary-navy"
          />
          <span>
            <strong>Cam kết pháp lý bắt buộc:</strong> Xác nhận chủ bãi đã ký Hợp đồng đối tác SmartPark, chịu trách
            nhiệm pháp lý hoàn toàn về bảo quản phương tiện trong bãi và đền bù 100% thiệt hại nếu xảy ra mất cắp/thất thoát.
          </span>
        </label>

        <div className="flex justify-end gap-2 lg:col-span-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-md border border-border-default px-4 text-xs font-semibold text-text-secondary"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[42px] rounded-md bg-primary-navy px-5 text-xs font-semibold text-white hover:bg-primary-navy-hover disabled:opacity-60"
          >
            {submitting ? "Đang lưu hồ sơ..." : "Lưu hồ sơ (Trạng thái CHỜ THẨM ĐỊNH KYC)"}
          </button>
        </div>
      </form>
    </section>
  );
}
