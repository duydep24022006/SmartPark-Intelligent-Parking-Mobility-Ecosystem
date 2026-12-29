package com.smartpark.modules.lot.dto.response;

import java.util.Map;
import java.util.UUID;

public record LotLiveSummaryDto(
        UUID id,
        String name,
        String address,
        double latitude,
        double longitude,
        String partnerName,
        String lotType,
        String environment,
        String operatingMode,
        String uiPreset,
        String status,
        long configVersion,
        int capacity,
        int present,
        int held,
        int available,
        int motorbikeCapacity,
        int motorbikeAvailable,
        int carCapacity,
        int carAvailable,
        Map<String, Boolean> capabilities
) {
}
