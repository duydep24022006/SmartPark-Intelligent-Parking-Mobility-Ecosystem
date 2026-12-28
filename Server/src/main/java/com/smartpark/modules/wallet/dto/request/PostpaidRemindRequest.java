package com.smartpark.modules.wallet.dto.request;

import jakarta.validation.constraints.Size;

public record PostpaidRemindRequest(
        @Size(max = 500, message = "Nội dung nhắc nợ tối đa 500 ký tự")
        String message
) {}
