package com.smartpark.modules.residential.controller;
import com.smartpark.modules.residential.service.GoResidentService;

import com.smartpark.modules.residential.dto.response.GoResidentialOverviewDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
@RequestMapping("/api/v1/me/residential")
public class GoResidentController {

    private final GoResidentService service;

    public GoResidentController(GoResidentService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<GoResidentialOverviewDto> getResidentialOverview() {
        return ResponseEntity.ok(service.getOverview());
    }

    @PostMapping("/bills/{billId}/pay")
    public ResponseEntity<GoResidentialOverviewDto> payResidentBill(
            @PathVariable UUID billId,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.ok(service.payResidentBill(billId, idempotencyKey));
    }
}
