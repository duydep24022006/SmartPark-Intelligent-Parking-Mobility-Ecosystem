package com.smartpark.modules.monitoring.dto.request;

public record PartnerDeviceActionRequest(
        String action,
        String reason
) {}
