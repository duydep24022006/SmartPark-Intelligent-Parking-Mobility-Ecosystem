package com.smartpark.modules.monitoring.dto.response;

import java.util.List;

public record MonitoringOverviewDto(
        int totalDevices,
        int onlineDevices,
        int warningDevices,
        Double avgLatencySec,
        long openIncidents,
        boolean hasLiveHardwareTelemetry,
        List<MonitoringDeviceDto> devices
) {}
