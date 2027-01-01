package com.smartpark.modules.lot.dto.response;

import java.time.Instant;
import java.util.UUID;

public record SystemSessionDto(
        UUID id,
        UUID lotId,
        String lotName,
        String plate,
        String vehicleType,
        String customerName,
        String smartId,
        Instant entryAt,
        Instant paidAt,
        Instant exitAt,
        Long totalFee,
        String pricingStatus,
        String status,
        String parkingNote
) {
}
