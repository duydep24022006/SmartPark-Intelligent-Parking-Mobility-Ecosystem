package com.smartpark.modules.lot.dto.response;

import java.util.UUID;

public record PartnerSummaryDto(
        UUID lotId,
        String name,
        String ownerName,
        String lotType,
        String operatingMode,
        String status,
        int lotsCount,
        long monthlyRevenue
) {
}
