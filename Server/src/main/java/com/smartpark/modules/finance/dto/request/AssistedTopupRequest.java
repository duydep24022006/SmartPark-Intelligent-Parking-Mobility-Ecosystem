package com.smartpark.modules.finance.dto.request;

public record AssistedTopupRequest(
        String recipientSmartId,
        long amount,
        String idempotencyKey,
        String note
) {}
