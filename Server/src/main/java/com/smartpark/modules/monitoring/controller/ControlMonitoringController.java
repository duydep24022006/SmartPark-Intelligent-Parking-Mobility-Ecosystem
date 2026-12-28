package com.smartpark.modules.monitoring.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.monitoring.service.DeviceMonitoringService;

import com.smartpark.modules.monitoring.dto.request.DeviceActionRequest;
import com.smartpark.modules.monitoring.dto.request.DeviceHeartbeatRequest;
import com.smartpark.modules.monitoring.dto.response.MonitoringDeviceDto;
import com.smartpark.modules.monitoring.dto.response.MonitoringOverviewDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/super-admin/monitoring")
public class ControlMonitoringController {

    private final DeviceMonitoringService deviceMonitoringService;

    public ControlMonitoringController(DeviceMonitoringService deviceMonitoringService) {
        this.deviceMonitoringService = deviceMonitoringService;
    }

    @GetMapping
    public ResponseEntity<MonitoringOverviewDto> getMonitoringOverview() {
        return ResponseEntity.ok(deviceMonitoringService.getMonitoringOverview());
    }

    @PostMapping("/devices/{deviceId}/action")
    public ResponseEntity<MonitoringDeviceDto> performDeviceAction(
            @PathVariable UUID deviceId,
            @Valid @RequestBody DeviceActionRequest request) {
        return ResponseEntity.ok(deviceMonitoringService.performDeviceAction(deviceId, request));
    }

    @PostMapping("/devices/{deviceId}/heartbeat")
    public ResponseEntity<MonitoringDeviceDto> recordDeviceHeartbeat(
            @PathVariable UUID deviceId,
            @Valid @RequestBody DeviceHeartbeatRequest request) {
        return ResponseEntity.ok(deviceMonitoringService.recordDeviceHeartbeat(deviceId, request));
    }
}
