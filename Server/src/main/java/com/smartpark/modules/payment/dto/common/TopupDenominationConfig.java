package com.smartpark.modules.payment.dto.common;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Size;

public record TopupDenominationConfig(
        @Max(value = 100_000_000, message = "Mệnh giá thanh toán tối đa 100.000.000đ")
        long pay,
        @Max(value = 100_000_000, message = "Mệnh giá ví chính tối đa 100.000.000đ")
        long main,
        @Max(value = 100_000_000, message = "Thưởng nạp tối đa 100.000.000đ")
        long bonus,
        @Max(value = 1_000_000, message = "Điểm thưởng tối đa 1.000.000")
        int points,
        @Size(max = 100, message = "Nhãn mệnh giá tối đa 100 ký tự")
        String label,
        boolean active
) {}
