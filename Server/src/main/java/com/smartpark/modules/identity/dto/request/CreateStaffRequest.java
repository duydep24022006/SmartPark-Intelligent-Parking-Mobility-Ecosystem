package com.smartpark.modules.identity.dto.request;

public record CreateStaffRequest(
        String fullName,
        String email,
        String phone,
        String role
) {}
