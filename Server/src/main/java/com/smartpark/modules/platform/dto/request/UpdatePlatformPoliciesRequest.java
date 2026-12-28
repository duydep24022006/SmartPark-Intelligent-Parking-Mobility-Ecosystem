package com.smartpark.modules.platform.dto.request;

public record UpdatePlatformPoliciesRequest(
        double commissionRatePercent,
        int defaultHoldMinutes,
        long defaultPostpaidLimitVnd,
        int overdueLockDays,
        boolean announcementActive,
        String systemAnnouncement,
        Integer expectedVersion,
        String reason
) {}
