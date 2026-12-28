package com.smartpark.modules.pass.dto.response;

import java.util.UUID;

public record ServicePlanDto(
        UUID id,
        String name,
        String vehicleType,
        long price,
        int validDays,
        boolean active
) {}
