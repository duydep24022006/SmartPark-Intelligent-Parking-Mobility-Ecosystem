package com.smartpark.modules.identity.dto.request;

public record CreateControlStaffRequest(
        String fullName,
        String email,
        String phone,
        String role
) {}
