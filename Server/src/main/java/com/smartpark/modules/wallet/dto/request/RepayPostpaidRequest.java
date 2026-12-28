package com.smartpark.modules.wallet.dto.request;

import jakarta.validation.constraints.Min;

public record RepayPostpaidRequest(
        @Min(value = 1_000L, message = "Số tiền thanh toán dư nợ phải từ 1.000đ trở lên")
        long amount
) {
}
