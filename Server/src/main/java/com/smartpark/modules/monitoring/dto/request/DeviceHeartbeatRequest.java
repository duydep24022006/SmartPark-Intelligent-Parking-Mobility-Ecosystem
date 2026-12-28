package com.smartpark.modules.monitoring.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Size;

public record DeviceHeartbeatRequest(
        @Max(value = 300_000, message = "Độ trễ tối đa 300.000ms")
        int latencyMs,
        boolean healthy,
        @Size(max = 40, message = "Chế độ telemetry tối đa 40 ký tự")
        String telemetryMode,
        @Size(max = 500, message = "Ghi chú heartbeat tối đa 500 ký tự")
        String note
) {}
