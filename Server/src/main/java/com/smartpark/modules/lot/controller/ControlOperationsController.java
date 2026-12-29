package com.smartpark.modules.lot.controller;

import com.smartpark.modules.lot.dto.request.ReviewKycRequest;
import com.smartpark.modules.lot.dto.request.ToggleMaintenanceRequest;
import com.smartpark.modules.lot.dto.request.UpdatePartnerStatusRequest;
import com.smartpark.modules.lot.dto.request.UpdatePostpaidRequest;
import com.smartpark.modules.lot.dto.response.AuditLogItemDto;
import com.smartpark.modules.lot.dto.response.CustomerSummaryDto;
import com.smartpark.modules.lot.dto.response.KycVehicleItemDto;
import com.smartpark.modules.lot.dto.response.LotLiveSummaryDto;
import com.smartpark.modules.lot.dto.response.MaintenanceStateDto;
import com.smartpark.modules.lot.dto.response.PartnerSummaryDto;
import com.smartpark.modules.lot.dto.response.PostpaidAccountDto;
import com.smartpark.modules.lot.dto.response.SystemSessionDto;
import com.smartpark.modules.lot.service.ControlOperationsService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/**
 * Live Control Portal APIs backed by PostgreSQL (SRS S02, S14, S15, S21-S24, S49).
 */
@RestController
@RequestMapping("/api/v1/super-admin")
public class ControlOperationsController {

    private final ControlOperationsService operationsService;

    public ControlOperationsController(ControlOperationsService operationsService) {
        this.operationsService = operationsService;
    }

    @GetMapping("/lots")
    public ResponseEntity<List<LotLiveSummaryDto>> listLots() {
        return ResponseEntity.ok(operationsService.listControlLots());
    }

    @GetMapping("/sessions")
    public ResponseEntity<List<SystemSessionDto>> listSessions(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String q) {
        return ResponseEntity.ok(operationsService.listControlSessions(status, q));
    }

    @GetMapping("/postpaid")
    public ResponseEntity<List<PostpaidAccountDto>> listPostpaid() {
        return ResponseEntity.ok(operationsService.listPostpaidAccounts());
    }

    @PatchMapping("/postpaid/{userId}")
    public ResponseEntity<PostpaidAccountDto> updatePostpaid(
            @PathVariable UUID userId,
            @Valid @RequestBody UpdatePostpaidRequest request) {
        return ResponseEntity.ok(operationsService.updatePostpaidAccount(userId, request));
    }

    @GetMapping("/audit-logs")
    public ResponseEntity<List<AuditLogItemDto>> listAuditLogs() {
        return ResponseEntity.ok(operationsService.listAuditLogs());
    }

    @GetMapping("/customers")
    public ResponseEntity<List<CustomerSummaryDto>> listCustomers() {
        return ResponseEntity.ok(operationsService.listCustomers());
    }

    @GetMapping("/partners")
    public ResponseEntity<List<PartnerSummaryDto>> listPartners() {
        return ResponseEntity.ok(operationsService.listPartners());
    }

    @PatchMapping("/partners/{lotId}/status")
    public ResponseEntity<PartnerSummaryDto> updatePartnerStatus(
            @PathVariable UUID lotId,
            @Valid @RequestBody UpdatePartnerStatusRequest request) {
        return ResponseEntity.ok(operationsService.updatePartnerStatus(lotId, request));
    }

    @GetMapping("/kyc-vehicles")
    public ResponseEntity<List<KycVehicleItemDto>> listKycVehicles() {
        return ResponseEntity.ok(operationsService.listKycVehicles());
    }

    @PatchMapping("/kyc-vehicles/{vehicleId}")
    public ResponseEntity<KycVehicleItemDto> reviewKycVehicle(
            @PathVariable UUID vehicleId,
            @Valid @RequestBody ReviewKycRequest request) {
        return ResponseEntity.ok(operationsService.reviewKycVehicle(vehicleId, request));
    }

    @GetMapping("/settings/maintenance")
    public ResponseEntity<MaintenanceStateDto> getMaintenance() {
        return ResponseEntity.ok(operationsService.getMaintenanceState());
    }

    @PostMapping("/settings/maintenance")
    public ResponseEntity<MaintenanceStateDto> toggleMaintenance(
            @Valid @RequestBody ToggleMaintenanceRequest request) {
        return ResponseEntity.ok(operationsService.toggleMaintenance(request));
    }
}
