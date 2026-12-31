package com.smartpark.modules.pass.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreateServicePlanRequest(
        @NotBlank(message = "Tên gói vé tháng không được để trống")
        @Size(max = CreateServicePlanRequest.MAX_NAME_LENGTH, message = CreateServicePlanRequest.NAME_TOO_LONG)
        String name,
        @Size(max = 30, message = "Loại phương tiện tối đa 30 ký tự")
        String vehicleType,
        @Min(value = 0, message = "Giá gói dịch vụ không được âm")
        @Max(value = 100_000_000, message = "Giá gói dịch vụ tối đa 100.000.000đ")
        long price,
        @Min(value = 1, message = "Số ngày hiệu lực tối thiểu 1 ngày")
        @Max(value = CreateServicePlanRequest.MAX_VALID_DAYS, message = "Số ngày hiệu lực tối đa 365 ngày")
        Integer validDays
) {
    public static final int MAX_NAME_LENGTH = 100;
    public static final int MAX_VALID_DAYS = 365;
    public static final String NAME_TOO_LONG = "Tên gói vé tháng tối đa 100 ký tự";
}
