package com.smartpark.modules.identity.dto.request;

public record UpdateCustomerStatusRequest(
        String status,
        String reason
) {}
