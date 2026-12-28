package com.smartpark.modules.identity.controller;

import jakarta.validation.Valid;
import com.smartpark.modules.identity.service.PartnerStaffService;

import com.smartpark.modules.identity.dto.request.CreateStaffRequest;
import com.smartpark.modules.identity.dto.request.UpdateStaffStatusRequest;
import com.smartpark.modules.identity.dto.response.StaffMemberDto;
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
@RequestMapping("/api/v1/partner/lots/{lotId}/staff")
public class PartnerStaffController {

    private final PartnerStaffService staffService;

    public PartnerStaffController(PartnerStaffService staffService) {
        this.staffService = staffService;
    }

    @GetMapping
    public ResponseEntity<List<StaffMemberDto>> listStaff(@PathVariable UUID lotId) {
        return ResponseEntity.ok(staffService.listStaff(lotId));
    }

    @PostMapping
    public ResponseEntity<StaffMemberDto> createStaff(
            @PathVariable UUID lotId,
            @Valid @RequestBody CreateStaffRequest request) {
        return ResponseEntity.ok(staffService.createStaff(lotId, request));
    }

    @PatchMapping("/{roleGrantId}")
    public ResponseEntity<StaffMemberDto> updateStaffStatus(
            @PathVariable UUID lotId,
            @PathVariable UUID roleGrantId,
            @Valid @RequestBody UpdateStaffStatusRequest request) {
        return ResponseEntity.ok(staffService.updateStaffStatus(lotId, roleGrantId, request));
    }
}
