package com.smartpark.modules.monitoring.dto.request;

public record DeviceHeartbeatRequest(
        int latencyMs,
        boolean healthy,
        String telemetryMode,
        String note
) {}
