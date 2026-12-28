package com.smartpark.modules.pass.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.pass.service.PartnerServicePlanService;

import com.smartpark.modules.pass.dto.request.CreateServicePlanRequest;
import com.smartpark.modules.pass.dto.request.UpdateServicePlanRequest;
import com.smartpark.modules.pass.dto.response.ServicePlanDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/services")
public class PartnerServicePlanController {

    private final PartnerServicePlanService servicePlanService;

    public PartnerServicePlanController(PartnerServicePlanService servicePlanService) {
        this.servicePlanService = servicePlanService;
    }

    @GetMapping
    public ResponseEntity<List<ServicePlanDto>> listServices(@PathVariable UUID lotId) {
        return ResponseEntity.ok(servicePlanService.listServices(lotId));
    }

    @PostMapping
    public ResponseEntity<ServicePlanDto> createService(
            @PathVariable UUID lotId,
            @Valid @RequestBody CreateServicePlanRequest request) {
        return ResponseEntity.ok(servicePlanService.createService(lotId, request));
    }

    @PatchMapping("/{planId}")
    public ResponseEntity<ServicePlanDto> updateService(
            @PathVariable UUID lotId,
            @PathVariable UUID planId,
            @Valid @RequestBody UpdateServicePlanRequest request) {
        return ResponseEntity.ok(servicePlanService.updateService(lotId, planId, request));
    }
}
