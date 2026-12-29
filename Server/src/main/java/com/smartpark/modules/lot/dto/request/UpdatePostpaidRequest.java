package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;

public record UpdatePostpaidRequest(
        @Min(value = 0, message = "Hạn mức ví trả sau không được âm")
        @Max(value = 100_000_000, message = "Hạn mức ví trả sau tối đa 100.000.000đ")
        Long creditLimit,
        @Size(max = 30, message = "Trạng thái ví trả sau tối đa 30 ký tự")
        String creditStatus,
        @Size(max = 500, message = "Lý do điều chỉnh tối đa 500 ký tự")
        String reason
) {
}
