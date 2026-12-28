package com.smartpark.modules.lot.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.lot.service.PartnerManagementService;

import com.smartpark.modules.lot.dto.request.CreatePartnerLotRequest;
import com.smartpark.modules.lot.dto.response.CreatePartnerLotResponse;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/super-admin/partners")
public class ControlPartnerController {

    private final PartnerManagementService partnerManagementService;

    public ControlPartnerController(PartnerManagementService partnerManagementService) {
        this.partnerManagementService = partnerManagementService;
    }

    @PostMapping
    public ResponseEntity<CreatePartnerLotResponse> createPartnerLot(
            @Valid @RequestBody CreatePartnerLotRequest request) {
        return ResponseEntity.ok(partnerManagementService.createPartnerLot(request));
    }
}
