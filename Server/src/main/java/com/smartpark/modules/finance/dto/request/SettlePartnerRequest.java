package com.smartpark.modules.finance.dto.request;

import jakarta.validation.constraints.Size;
import java.util.UUID;

public record SettlePartnerRequest(
        UUID settlementId,
        @Size(max = 120, message = "Mã chứng từ chuyển khoản tối đa 120 ký tự")
        String transferRef,
        @Size(max = 64, message = "Idempotency key tối đa 64 ký tự")
        String idempotencyKey,
        @Size(max = 500, message = "Ghi chú đối soát tối đa 500 ký tự")
        String reason
) {}
