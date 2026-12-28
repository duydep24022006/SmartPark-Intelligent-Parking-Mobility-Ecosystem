package com.smartpark.modules.wallet.dto.response;

import java.time.Instant;

public record PostpaidHistoryItemDto(
        String id,
        Instant timestamp,
        String category,
        String kind,
        String actor,
        String detail,
        long amountVnd
) {}
