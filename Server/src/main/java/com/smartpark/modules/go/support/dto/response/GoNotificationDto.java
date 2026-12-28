package com.smartpark.modules.go.support.dto.response;

import java.time.Instant;
import java.util.UUID;

public record GoNotificationDto(
        UUID id,
        String type,
        String body,
        String status,
        Instant createdAt,
        Instant readAt
) {
}
