package com.smartpark.modules.pass.dto.response;

import java.util.UUID;

public record AvailablePassPlanDto(
        UUID id,
        UUID lotId,
        String lotName,
        String name,
        String vehicleType,
        long price,
        int validDays
) {
}
