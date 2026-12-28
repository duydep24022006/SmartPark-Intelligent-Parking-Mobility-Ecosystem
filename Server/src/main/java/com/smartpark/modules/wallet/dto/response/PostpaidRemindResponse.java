package com.smartpark.modules.wallet.dto.response;

import java.util.UUID;

public record PostpaidRemindResponse(
        UUID userId,
        UUID walletId,
        String smartId,
        boolean sent,
        String dedupKey,
        String message
) {}
