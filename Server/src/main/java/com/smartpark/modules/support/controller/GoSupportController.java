package com.smartpark.modules.support.controller;
import com.smartpark.modules.support.service.GoSupportService;

import com.smartpark.modules.support.dto.request.CreateGoSupportTicketRequest;
import com.smartpark.modules.support.dto.response.GoLoyaltyOverviewDto;
import com.smartpark.modules.support.dto.response.GoNotificationDto;
import com.smartpark.modules.support.dto.response.GoSupportTicketDto;
import jakarta.validation.Valid;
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
@RequestMapping("/api/v1/me")
public class GoSupportController {

    private final GoSupportService service;

    public GoSupportController(GoSupportService service) {
        this.service = service;
    }

    @GetMapping("/tickets")
    public ResponseEntity<List<GoSupportTicketDto>> listTickets() {
        return ResponseEntity.ok(service.listTickets());
    }

    @PostMapping("/tickets")
    public ResponseEntity<GoSupportTicketDto> createTicket(@Valid @RequestBody CreateGoSupportTicketRequest request) {
        return ResponseEntity.ok(service.createTicket(request));
    }

    @GetMapping("/loyalty")
    public ResponseEntity<GoLoyaltyOverviewDto> getLoyalty() {
        return ResponseEntity.ok(service.getLoyaltyOverview());
    }

    @GetMapping("/notifications")
    public ResponseEntity<List<GoNotificationDto>> listNotifications() {
        return ResponseEntity.ok(service.listNotifications());
    }

    @PatchMapping("/notifications/{notificationId}/read")
    public ResponseEntity<GoNotificationDto> markRead(@PathVariable UUID notificationId) {
        return ResponseEntity.ok(service.markNotificationRead(notificationId));
    }
}
