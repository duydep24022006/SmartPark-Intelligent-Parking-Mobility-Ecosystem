package com.smartpark.modules.lot.controller;

import com.smartpark.modules.lot.dto.request.CreatePartnerLotRequest;
import com.smartpark.modules.lot.dto.request.ReviewPartnerKycRequest;
import com.smartpark.modules.lot.dto.response.CreatePartnerLotResponse;
import com.smartpark.modules.lot.dto.response.PartnerKycProfileResponse;
import com.smartpark.modules.lot.service.PartnerKycService;
import com.smartpark.modules.lot.service.PartnerManagementService;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/super-admin/partners")
public class ControlPartnerController {

    private final PartnerManagementService partnerManagementService;
    private final PartnerKycService partnerKycService;

    public ControlPartnerController(PartnerManagementService partnerManagementService) {
        this(partnerManagementService, null);
    }

    @Autowired
    public ControlPartnerController(PartnerManagementService partnerManagementService,
                                    PartnerKycService partnerKycService) {
        this.partnerManagementService = partnerManagementService;
        this.partnerKycService = partnerKycService;
    }

    @PostMapping
    public ResponseEntity<CreatePartnerLotResponse> createPartnerLot(
            @Valid @RequestBody CreatePartnerLotRequest request) {
        return ResponseEntity.ok(partnerManagementService.createPartnerLot(request));
    }

    @GetMapping("/{lotId}/kyc")
    public ResponseEntity<PartnerKycProfileResponse> getPartnerKyc(@PathVariable UUID lotId) {
        return ResponseEntity.ok(partnerKycService.getPartnerKycProfile(lotId));
    }

    @PostMapping("/{lotId}/kyc/review")
    public ResponseEntity<PartnerKycProfileResponse> reviewPartnerKyc(
            @PathVariable UUID lotId,
            @Valid @RequestBody ReviewPartnerKycRequest request) {
        return ResponseEntity.ok(partnerKycService.reviewPartnerKyc(lotId, request));
    }
}
