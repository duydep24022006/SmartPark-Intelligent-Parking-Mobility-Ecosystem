package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record VehicleCapacityAdjustment(
        @NotBlank(message = "Loại phương tiện không được để trống")
        @Size(max = 30, message = "Loại phương tiện tối đa 30 ký tự")
        String vehicleType,
        @Min(value = 0, message = "Sức chứa không được âm")
        @Max(value = 100_000, message = "Sức chứa tối đa 100.000 chỗ")
        int newCapacity,
        @Min(value = 0, message = "Hạn mức giữ chỗ không được âm")
        @Max(value = 100_000, message = "Hạn mức giữ chỗ tối đa 100.000 chỗ")
        Integer newReservationQuota
) {}
