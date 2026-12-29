package com.smartpark.modules.lot.dto.response;

import java.util.UUID;

public record PostpaidAccountDto(
        UUID userId,
        UUID walletId,
        String smartId,
        String customerName,
        String email,
        long mainBalance,
        boolean creditEnabled,
        long creditLimit,
        long creditUsed,
        long overdueDays,
        String creditStatus
) {
}
