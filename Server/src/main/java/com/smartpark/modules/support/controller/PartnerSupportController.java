package com.smartpark.modules.support.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.support.service.PartnerSupportService;

import com.smartpark.modules.support.dto.request.CreatePartnerSupportTicketRequest;
import com.smartpark.modules.support.dto.response.PartnerSupportTicketDto;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/partner/lots/{lotId}/support")
public class PartnerSupportController {

    private final PartnerSupportService supportService;

    public PartnerSupportController(PartnerSupportService supportService) {
        this.supportService = supportService;
    }

    @GetMapping
    public ResponseEntity<List<PartnerSupportTicketDto>> listLotTickets(@PathVariable UUID lotId) {
        return ResponseEntity.ok(supportService.listLotTickets(lotId));
    }

    @PostMapping
    public ResponseEntity<PartnerSupportTicketDto> createTicket(
            @PathVariable UUID lotId,
            @Valid @RequestBody CreatePartnerSupportTicketRequest request) {
        return ResponseEntity.ok(supportService.createTicket(lotId, request));
    }
}
