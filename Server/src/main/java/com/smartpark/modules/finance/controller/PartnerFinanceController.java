package com.smartpark.modules.finance.controller;

import com.smartpark.modules.finance.service.PartnerFinanceService;

import com.smartpark.modules.finance.dto.response.PartnerFinanceOverviewDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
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
    public void retiredAssistedTopup(@PathVariable UUID lotId) {
        financeService.rejectRetiredAssistedTopup(lotId);
    }
}
