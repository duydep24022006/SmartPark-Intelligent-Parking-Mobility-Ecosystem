package com.smartpark.modules.parking.dto.response;

import java.time.Instant;

/** Owner-scoped snapshot, not a notification delivery or reservation transition. */
public record ReservationReminderSummaryDto(Instant checkedAt, long dueCount, Instant earliestHoldUntil) {}
