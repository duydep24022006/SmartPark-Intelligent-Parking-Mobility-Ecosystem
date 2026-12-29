package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ReviewKycRequest(
        @NotBlank(message = "Quyết định duyệt KYC không được để trống")
        @Size(max = 30, message = "Quyết định duyệt KYC tối đa 30 ký tự")
        String decision,
        @Size(max = 500, message = "Ghi chú KYC tối đa 500 ký tự")
        String reason
) {
}
