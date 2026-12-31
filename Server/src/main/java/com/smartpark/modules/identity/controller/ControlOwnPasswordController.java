package com.smartpark.modules.identity.controller;

import com.smartpark.modules.identity.dto.request.ControlChangePasswordRequest;
import com.smartpark.modules.identity.service.ControlOwnPasswordService;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/super-admin/account")
public class ControlOwnPasswordController {
    private final ControlOwnPasswordService service;
    public ControlOwnPasswordController(ControlOwnPasswordService service) { this.service=service; }

    @PostMapping("/change-password")
    public ResponseEntity<Map<String,Object>> changePassword(@Valid @RequestBody ControlChangePasswordRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.change(request));
    }
}
