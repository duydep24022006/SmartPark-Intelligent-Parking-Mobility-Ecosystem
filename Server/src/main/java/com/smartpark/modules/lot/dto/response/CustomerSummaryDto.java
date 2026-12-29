package com.smartpark.modules.lot.dto.response;

import java.util.UUID;

public record CustomerSummaryDto(
        UUID userId,
        String smartId,
        String fullName,
        String email,
        String phone,
        String status,
        int vehicleCount,
        long mainBalance,
        long creditUsed,
        String creditStatus
) {
}
