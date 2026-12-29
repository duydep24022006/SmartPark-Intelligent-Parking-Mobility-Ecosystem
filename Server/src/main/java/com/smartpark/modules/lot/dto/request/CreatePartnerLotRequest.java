package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Request DTO khởi tạo hồ sơ Đối tác & Bãi xe kèm thông tin xác minh pháp lý KYC (chỉ SYS_ADMIN).
 */
public record CreatePartnerLotRequest(
        @NotBlank(message = "Tên bãi xe không được để trống")
        @Size(max = 150, message = "Tên bãi xe tối đa 150 ký tự")
        String lotName,
        @Size(max = 300, message = "Địa chỉ bãi xe tối đa 300 ký tự")
        String address,
        @DecimalMin(value = "-90.0", message = "Vĩ độ phải nằm trong khoảng -90 đến 90")
        @DecimalMax(value = "90.0", message = "Vĩ độ phải nằm trong khoảng -90 đến 90")
        Double latitude,
        @DecimalMin(value = "-180.0", message = "Kinh độ phải nằm trong khoảng -180 đến 180")
        @DecimalMax(value = "180.0", message = "Kinh độ phải nằm trong khoảng -180 đến 180")
        Double longitude,
        @Size(max = 30, message = "Nguồn định vị tối đa 30 ký tự")
        String locationSource,
        @Size(max = 150, message = "Tên chủ bãi tối đa 150 ký tự")
        String ownerFullName,
        @NotBlank(message = "Email chủ bãi không được để trống")
        @Size(max = 254, message = "Email chủ bãi tối đa 254 ký tự")
        String ownerEmail,
        @Size(max = 30, message = "Số điện thoại chủ bãi tối đa 30 ký tự")
        String ownerPhone,
        @Size(max = 30, message = "Loại hình bãi tối đa 30 ký tự")
        String lotType,
        @Size(max = 30, message = "Chế độ vận hành tối đa 30 ký tự")
        String operatingMode,
        @Size(max = 30, message = "Môi trường bãi tối đa 30 ký tự")
        String environment,
        @Min(value = 0, message = "Sức chứa xe máy không được âm")
        @Max(value = 100_000, message = "Sức chứa xe máy tối đa 100.000 chỗ")
        int motorbikeCapacity,
        @Min(value = 0, message = "Sức chứa ô tô không được âm")
        @Max(value = 100_000, message = "Sức chứa ô tô tối đa 100.000 chỗ")
        int carCapacity,
        // Partner KYC & Legal Liability Fields (lưu vào bảng partner_kyc_profiles)
        @Pattern(regexp = "^(\\d{12})?$", message = "Số CCCD chủ bãi phải gồm đúng 12 chữ số")
        String nationalIdNumber,
        @Size(max = 60, message = "Mã số thuế / GPKD tối đa 60 ký tự")
        String businessLicenseNo,
        @Size(max = 150, message = "Mã giấy phép mặt bằng / hợp đồng thuê tối đa 150 ký tự")
        String sitePermitRef,
        @Size(max = 100, message = "Tên ngân hàng tối đa 100 ký tự")
        String bankName,
        @Size(max = 40, message = "Số tài khoản ngân hàng tối đa 40 ký tự")
        String bankAccountNumber,
        @Size(max = 150, message = "Tên chủ tài khoản ngân hàng tối đa 150 ký tự")
        String bankAccountHolder,
        @Size(max = 80, message = "Số hợp đồng trách nhiệm pháp lý tối đa 80 ký tự")
        String contractNumber,
        @Min(value = 0, message = "Tiền ký quỹ bảo lãnh không được âm")
        @Max(value = 10_000_000_000L, message = "Tiền ký quỹ bảo lãnh vượt giới hạn cho phép")
        Long securityDepositVnd,
        Boolean liabilityPledgeSigned,
        @Size(max = 1000, message = "Ghi chú chứng từ / ảnh thực địa tối đa 1000 ký tự")
        String evidenceNotes
) {
    public CreatePartnerLotRequest(String lotName, String address, String ownerFullName, String ownerEmail,
                                   String ownerPhone, String lotType, String operatingMode, String environment,
                                   int motorbikeCapacity, int carCapacity) {
        this(lotName, address, null, null, null, ownerFullName, ownerEmail, ownerPhone, lotType, operatingMode,
                environment, motorbikeCapacity, carCapacity,
                null, null, null, null, null, null, null, null, null, null);
    }
}
