package com.smartpark.modules.payment.dto.common;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record PaymentGatewayConfig(
        @NotBlank(message = "Mã cổng thanh toán không được để trống")
        @Size(max = 40, message = "Mã cổng thanh toán tối đa 40 ký tự")
        String code,
        @NotBlank(message = "Tên cổng thanh toán không được để trống")
        @Size(max = 120, message = "Tên cổng thanh toán tối đa 120 ký tự")
        String name,
        boolean enabled,
        @Max(value = 100, message = "Phí cổng thanh toán tối đa 100%")
        double feePercent,
        @Size(max = 300, message = "Ghi chú cổng thanh toán tối đa 300 ký tự")
        String note
) {}
