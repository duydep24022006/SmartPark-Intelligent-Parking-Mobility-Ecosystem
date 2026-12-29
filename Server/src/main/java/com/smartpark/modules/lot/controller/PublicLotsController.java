package com.smartpark.modules.lot.controller;

import com.smartpark.modules.lot.dto.response.LotLiveSummaryDto;
import com.smartpark.modules.lot.service.ControlOperationsService;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * Public discovery endpoints (SRS V.6: /api/v1/public/lots — no auth required).
 */
@RestController
@RequestMapping("/api/v1/public")
public class PublicLotsController {

    private final ControlOperationsService operationsService;

    public PublicLotsController(ControlOperationsService operationsService) {
        this.operationsService = operationsService;
    }

    @GetMapping("/lots")
    public ResponseEntity<List<LotLiveSummaryDto>> listPublicLots() {
        return ResponseEntity.ok(operationsService.listPublicLots());
    }
}
