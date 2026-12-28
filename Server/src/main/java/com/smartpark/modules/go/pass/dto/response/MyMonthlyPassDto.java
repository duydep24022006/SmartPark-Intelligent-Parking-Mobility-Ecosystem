package com.smartpark.modules.go.pass.dto.response;

import java.time.Instant;
import java.util.UUID;

public record MyMonthlyPassDto(
        UUID id,
        UUID planId,
        String planName,
        UUID lotId,
        String lotName,
        UUID vehicleId,
        String plate,
        String vehicleType,
        Instant validFrom,
        Instant validUntil,
        String status
) {
}
