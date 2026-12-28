package com.smartpark.modules.platform.dto.response;

import java.time.Instant;

public record PlatformPoliciesDto(
        int version,
        Instant effectiveAt,
        double commissionRatePercent,
        int defaultHoldMinutes,
        long defaultPostpaidLimitVnd,
        int overdueLockDays,
        boolean announcementActive,
        String systemAnnouncement
) {}
