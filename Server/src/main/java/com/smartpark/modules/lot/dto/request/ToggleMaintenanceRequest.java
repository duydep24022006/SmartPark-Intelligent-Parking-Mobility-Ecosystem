package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.Size;

public record ToggleMaintenanceRequest(
        boolean enabled,
        @Size(max = 500, message = "Lý do bảo trì tối đa 500 ký tự")
        String reason
) {
}
