package com.smartpark.modules.lot.dto.response;

import java.time.Instant;

public record MaintenanceStateDto(
        boolean enabled,
        int version,
        String reason,
        Instant effectiveAt
) {
}
