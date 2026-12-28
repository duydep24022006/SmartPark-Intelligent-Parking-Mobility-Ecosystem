package com.smartpark.modules.wallet.dto.response;

import java.util.UUID;

public record WalletLimitsDto(
        UUID walletId,
        long oneTapLimit,
        long dailyLimit,
        long lowBalanceThreshold,
        boolean oneTapEnabled
) {
}
