package com.smartpark.modules.wallet.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

public record UpdateWalletLimitsRequest(
        @Min(value = 10_000L, message = "Hạn mức 1 chạm tối thiểu 10.000đ")
        @Max(value = 2_000_000L, message = "Hạn mức 1 chạm tối đa 2.000.000đ")
        long oneTapLimit,
        @Min(value = 50_000L, message = "Hạn mức ngày tối thiểu 50.000đ")
        @Max(value = 20_000_000L, message = "Hạn mức ngày tối đa 20.000.000đ")
        long dailyLimit,
        @Min(value = 0L, message = "Ngưỡng cảnh báo số dư thấp không được âm")
        @Max(value = 5_000_000L, message = "Ngưỡng cảnh báo số dư thấp tối đa 5.000.000đ")
        long lowBalanceThreshold
) {
}
