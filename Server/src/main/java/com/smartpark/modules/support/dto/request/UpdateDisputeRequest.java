package com.smartpark.modules.support.dto.request;

public record UpdateDisputeRequest(
        String status,
        String resolutionNote
) {}
