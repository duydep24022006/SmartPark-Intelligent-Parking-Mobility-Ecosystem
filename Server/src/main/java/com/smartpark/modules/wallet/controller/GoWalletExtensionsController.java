package com.smartpark.modules.wallet.controller;
import com.smartpark.modules.wallet.service.GoWalletExtensionsService;

import com.smartpark.modules.wallet.dto.request.RepayPostpaidRequest;
import com.smartpark.modules.wallet.dto.request.UpdateWalletLimitsRequest;
import com.smartpark.modules.wallet.dto.response.WalletLimitsDto;
import com.smartpark.modules.wallet.dto.response.GoDashboardResponse;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/me/wallet")
public class GoWalletExtensionsController {

    private final GoWalletExtensionsService service;

    public GoWalletExtensionsController(GoWalletExtensionsService service) {
        this.service = service;
    }

    @PostMapping("/repay-postpaid")
    public ResponseEntity<GoDashboardResponse> repayPostpaid(
            @Valid @RequestBody RepayPostpaidRequest request,
            @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey) {
        return ResponseEntity.ok(service.repayPostpaid(request, idempotencyKey));
    }

    @GetMapping("/limits")
    public ResponseEntity<WalletLimitsDto> getLimits() {
        return ResponseEntity.ok(service.getLimits());
    }

    @PatchMapping("/limits")
    public ResponseEntity<WalletLimitsDto> updateLimits(@Valid @RequestBody UpdateWalletLimitsRequest request) {
        return ResponseEntity.ok(service.updateLimits(request));
    }
}
