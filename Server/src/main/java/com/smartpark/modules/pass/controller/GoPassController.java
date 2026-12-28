package com.smartpark.modules.pass.controller;
import com.smartpark.modules.pass.service.GoPassService;

import com.smartpark.modules.pass.dto.request.PurchasePassRequest;
import com.smartpark.modules.pass.dto.response.GoPassesOverviewDto;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/passes")
public class GoPassController {

    private final GoPassService service;

    public GoPassController(GoPassService service) {
        this.service = service;
    }

    @GetMapping
    public ResponseEntity<GoPassesOverviewDto> getPasses() {
        return ResponseEntity.ok(service.getOverview());
    }

    @PostMapping("/purchase")
    public ResponseEntity<GoPassesOverviewDto> purchasePass(
            @Valid @RequestBody PurchasePassRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.ok(service.purchasePass(request, idempotencyKey));
    }
}
