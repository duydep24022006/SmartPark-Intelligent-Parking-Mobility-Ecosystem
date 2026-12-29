package com.smartpark.modules.lot.controller;
import com.smartpark.modules.lot.dto.PartnerWorkspaceDtos;
import com.smartpark.modules.lot.dto.request.UpdateLotLocationRequest;
import com.smartpark.modules.lot.dto.response.LotLocationResponse;

import com.smartpark.modules.lot.service.LotCapabilityGovernanceService;
import com.smartpark.modules.lot.service.PartnerManagementService;
import com.smartpark.modules.lot.service.PartnerWorkspaceService;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

/**
 * Partner lot-scoped endpoints (SRS V.6 & V.8: /api/v1/partner/lots/{lotId}/*, A42 / V31-01).
 */
@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}")
public class PartnerWorkspaceController {

    private final PartnerWorkspaceService partnerWorkspaceService;
    private final LotCapabilityGovernanceService capabilityGovernanceService;
    private final PartnerManagementService partnerManagementService;

    public PartnerWorkspaceController(PartnerWorkspaceService partnerWorkspaceService,
                                      LotCapabilityGovernanceService capabilityGovernanceService) {
        this(partnerWorkspaceService, capabilityGovernanceService, null);
    }

    @Autowired
    public PartnerWorkspaceController(PartnerWorkspaceService partnerWorkspaceService,
                                      LotCapabilityGovernanceService capabilityGovernanceService,
                                      PartnerManagementService partnerManagementService) {
        this.partnerWorkspaceService = partnerWorkspaceService;
        this.capabilityGovernanceService = capabilityGovernanceService;
        this.partnerManagementService = partnerManagementService;
    }

    @GetMapping("/workspace")
    public ResponseEntity<PartnerWorkspaceDtos.PartnerWorkspaceResponse> getWorkspace(@PathVariable UUID lotId) {
        return ResponseEntity.ok(partnerWorkspaceService.getWorkspace(lotId));
    }

    @GetMapping("/capacity")
    public ResponseEntity<PartnerWorkspaceDtos.LotCapacitySummaryResponse> getCapacity(@PathVariable UUID lotId) {
        return ResponseEntity.ok(partnerWorkspaceService.getCapacity(lotId));
    }

    @GetMapping("/capabilities")
    public ResponseEntity<PartnerWorkspaceDtos.LotCapabilitiesResponse> getCapabilities(@PathVariable UUID lotId) {
        PartnerWorkspaceDtos.LotCapabilitiesResponse response = capabilityGovernanceService.getPartnerCapabilities(lotId);
        return ResponseEntity.ok()
                .eTag(String.valueOf(response.configVersion()))
                .body(response);
    }

    @PatchMapping("/capabilities")
    public ResponseEntity<PartnerWorkspaceDtos.LotCapabilitiesResponse> updateCapabilities(
            @PathVariable UUID lotId,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            @Valid @RequestBody PartnerWorkspaceDtos.UpdateLotCapabilitiesRequest request) {
        PartnerWorkspaceDtos.LotCapabilitiesResponse response =
                capabilityGovernanceService.updatePartnerCapabilities(lotId, ifMatch, request);
        return ResponseEntity.ok()
                .eTag(String.valueOf(response.configVersion()))
                .body(response);
    }

    @PatchMapping("/location")
    public ResponseEntity<LotLocationResponse> updateLocation(
            @PathVariable UUID lotId,
            @Valid @RequestBody UpdateLotLocationRequest request) {
        return ResponseEntity.ok(partnerManagementService.updatePartnerLotLocation(lotId, request));
    }
}
