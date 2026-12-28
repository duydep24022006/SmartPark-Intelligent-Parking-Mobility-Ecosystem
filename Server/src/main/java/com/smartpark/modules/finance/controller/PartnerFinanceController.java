package com.smartpark.modules.finance.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.finance.service.PartnerFinanceService;

import com.smartpark.modules.finance.dto.request.AssistedTopupRequest;
import com.smartpark.modules.finance.dto.response.AssistedTopupResponse;
import com.smartpark.modules.finance.dto.response.PartnerFinanceOverviewDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/finance")
public class PartnerFinanceController {

    private final PartnerFinanceService financeService;

    public PartnerFinanceController(PartnerFinanceService financeService) {
        this.financeService = financeService;
    }

    @GetMapping
    public ResponseEntity<PartnerFinanceOverviewDto> getFinanceOverview(@PathVariable UUID lotId) {
        return ResponseEntity.ok(financeService.getLotFinanceOverview(lotId));
    }

    @PostMapping("/assisted-topup")
    public ResponseEntity<AssistedTopupResponse> assistedTopup(
            @PathVariable UUID lotId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
            @Valid @RequestBody AssistedTopupRequest request) {
        return ResponseEntity.ok(financeService.assistedTopup(lotId, request, idempotencyKey));
    }
}
