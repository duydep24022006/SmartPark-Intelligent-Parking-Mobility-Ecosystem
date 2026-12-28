package com.smartpark.modules.lot.dto.request;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Size;
import java.util.List;

public record AdjustCapacityRequest(
        @Size(max = 30, message = "Loại phương tiện tối đa 30 ký tự")
        String vehicleType,
        @Min(value = 0, message = "Sức chứa không được âm")
        @Max(value = 100_000, message = "Sức chứa tối đa 100.000 chỗ")
        Integer newCapacity,
        @Min(value = 0, message = "Hạn mức giữ chỗ không được âm")
        @Max(value = 100_000, message = "Hạn mức giữ chỗ tối đa 100.000 chỗ")
        Integer newReservationQuota,
        @Size(max = 10, message = "Danh sách điều chỉnh tối đa 10 loại phương tiện")
        List<@Valid VehicleCapacityAdjustment> adjustments,
        @Min(value = 0, message = "Tổng sức chứa không được âm")
        @Max(value = 200_000, message = "Tổng sức chứa tối đa 200.000 chỗ")
        Integer newTotalCapacity,
        @Size(max = 500, message = "Lý do điều chỉnh tối đa 500 ký tự")
        String reason
) {}
