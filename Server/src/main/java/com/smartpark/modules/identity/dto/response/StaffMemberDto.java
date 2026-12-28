package com.smartpark.modules.identity.dto.response;

import java.util.UUID;

public record StaffMemberDto(
        UUID roleGrantId,
        UUID userId,
        String smartId,
        String fullName,
        String email,
        String phone,
        String role,
        String status,
        boolean mustChangePassword
) {}
