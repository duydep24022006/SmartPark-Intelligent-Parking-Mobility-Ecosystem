package com.smartpark.modules.monitoring.dto.request;

public record DeviceActionRequest(
        String action,
        String reason
) {}
