package com.smartpark.modules.go.support.dto.response;

import java.time.Instant;
import java.util.UUID;

public record GoSupportTicketDto(
        UUID id,
        UUID lotId,
        String lotName,
        String subject,
        String status,
        boolean escalatedToSystem,
        Instant createdAt,
        String latestMessage
) {
}
