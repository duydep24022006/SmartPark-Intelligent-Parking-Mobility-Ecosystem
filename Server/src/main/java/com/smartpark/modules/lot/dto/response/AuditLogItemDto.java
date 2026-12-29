package com.smartpark.modules.lot.dto.response;

import java.time.Instant;
import java.util.UUID;

public record AuditLogItemDto(
        UUID id,
        Instant createdAt,
        String actorName,
        String actorRole,
        String action,
        String entityType,
        UUID entityId,
        String reason
) {
}
