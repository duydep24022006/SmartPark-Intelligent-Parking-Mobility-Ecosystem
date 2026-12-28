package com.smartpark.modules.finance.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AssistedTopupRequest(
        @NotBlank(message = "SmartID khách hàng không được để trống")
        @Size(max = 40, message = "SmartID tối đa 40 ký tự")
        String recipientSmartId,
        @Min(value = 10_000, message = "Số tiền nạp hộ tối thiểu 10.000đ")
        @Max(value = 50_000_000, message = "Số tiền nạp hộ tối đa 50.000.000đ")
        long amount,
        @Size(max = 64, message = "Idempotency key tối đa 64 ký tự")
        String idempotencyKey,
        @Size(max = 500, message = "Ghi chú nạp hộ tối đa 500 ký tự")
        String note
) {}
