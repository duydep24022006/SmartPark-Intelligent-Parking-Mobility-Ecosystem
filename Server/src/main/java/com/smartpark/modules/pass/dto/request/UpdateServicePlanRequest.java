package com.smartpark.modules.pass.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

public record UpdateServicePlanRequest(
        @Min(value = 0, message = "Giá gói dịch vụ không được âm")
        @Max(value = 100_000_000, message = "Giá gói dịch vụ tối đa 100.000.000đ")
        Long price,
        Boolean active
) {}
