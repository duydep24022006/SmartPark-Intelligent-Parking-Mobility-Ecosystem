package com.smartpark.modules.pass.dto.request;

public record CreateServicePlanRequest(
        String name,
        String vehicleType,
        long price,
        Integer validDays
) {}
