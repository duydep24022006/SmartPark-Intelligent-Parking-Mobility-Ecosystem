package com.smartpark.modules.platform.dto.response;

import java.time.Instant;

public record SystemOverviewResponse(
        long totalLots,
        long activeLots,
        long totalUsers,
        long activeParkingSessions,
        Instant generatedAtUtc
) {
}
