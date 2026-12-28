package com.smartpark.modules.pass.dto.request;

public record UpdateServicePlanRequest(
        Long price,
        Boolean active
) {}
