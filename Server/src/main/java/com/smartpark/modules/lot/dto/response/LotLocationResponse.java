package com.smartpark.modules.lot.dto.response;

import java.time.Instant;
import java.util.UUID;

/**
 * Response DTO trả về địa chỉ, tọa độ và nguồn định vị Google Maps đã lưu trong PostgreSQL.
 */
public record LotLocationResponse(
        UUID lotId,
        String address,
        double latitude,
        double longitude,
        String locationSource,
        Instant locationUpdatedAt
) {}
