package com.smartpark.modules.identity.dto.response;

import java.time.Instant;
import java.util.UUID;

public record AuthSessionItemDto(
        UUID id,
        UUID userId,
        String smartId,
        String fullName,
        String email,
        String portal,
        String deviceLabel,
        Instant createdAt,
        Instant expiresAt,
        boolean active
) {}
