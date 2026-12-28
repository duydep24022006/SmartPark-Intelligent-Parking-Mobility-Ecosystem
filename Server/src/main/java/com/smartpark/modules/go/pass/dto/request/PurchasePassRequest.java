package com.smartpark.modules.go.pass.dto.request;

import jakarta.validation.constraints.NotNull;

import java.util.UUID;

public record PurchasePassRequest(
        @NotNull(message = "Vui lòng chọn gói vé tháng cần mua")
        UUID planId,
        @NotNull(message = "Vui lòng chọn phương tiện áp dụng vé tháng")
        UUID vehicleId
) {
}
