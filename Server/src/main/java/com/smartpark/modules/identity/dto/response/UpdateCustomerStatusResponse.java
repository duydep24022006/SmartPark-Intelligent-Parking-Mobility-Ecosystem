package com.smartpark.modules.identity.dto.response;

import java.util.UUID;

public record UpdateCustomerStatusResponse(
        UUID userId,
        String smartId,
        String status
) {}
