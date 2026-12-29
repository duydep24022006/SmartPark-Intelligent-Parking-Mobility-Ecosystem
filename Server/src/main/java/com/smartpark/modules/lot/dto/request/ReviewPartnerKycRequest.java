package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * Request DTO thẩm định 5 tiêu chí KYC pháp lý & thực địa cho bãi xe (chỉ SYS_ADMIN).
 */
public record ReviewPartnerKycRequest(
        @NotBlank(message = "Vui lòng chọn quyết định thẩm định (APPROVED hoặc REJECTED)")
        @Size(max = 20, message = "Quyết định thẩm định tối đa 20 ký tự")
        String decision,
        boolean identityVerified,
        boolean sitePermitVerified,
        boolean fieldInspectionDone,
        boolean bankOwnerMatched,
        boolean liabilityContractSigned,
        @NotBlank(message = "Vui lòng nhập biên bản / ghi chú thẩm định (tối thiểu 10 ký tự)")
        @Size(min = 10, max = 1000, message = "Ghi chú thẩm định phải từ 10 đến 1000 ký tự")
        String reviewNotes
) {}
