package com.smartpark.modules.finance.dto.request;

import java.util.UUID;

public record SettlePartnerRequest(
        UUID settlementId,
        String transferRef,
        String idempotencyKey,
        String reason
) {}
