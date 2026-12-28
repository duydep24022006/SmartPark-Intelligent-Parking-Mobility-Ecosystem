package com.smartpark.modules.identity.controller;
import com.smartpark.modules.identity.service.GoAccountService;

import com.smartpark.modules.identity.dto.request.ChangePasswordRequest;
import com.smartpark.modules.identity.dto.request.UpdateGoProfileRequest;
import com.smartpark.modules.identity.dto.AuthDtos;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/me")
public class GoAccountController {

    private final GoAccountService service;

    public GoAccountController(GoAccountService service) {
        this.service = service;
    }

    @PatchMapping("/profile")
    public ResponseEntity<AuthDtos.AuthenticatedUserResponse> updateProfile(
            @Valid @RequestBody UpdateGoProfileRequest request) {
        return ResponseEntity.ok(service.updateProfile(request));
    }

    @PostMapping("/change-password")
    public ResponseEntity<Map<String, Object>> changePassword(
            @Valid @RequestBody ChangePasswordRequest request) {
        return ResponseEntity.ok(service.changePassword(request));
    }
}
