package com.smartpark.modules.go.support.dto.response;

import java.time.Instant;
import java.util.UUID;

public record GoPromotionDto(
        UUID id,
        String code,
        String title,
        String scope,
        String discountType,
        long discountValue,
        Long maxDiscount,
        Instant validUntil
) {
}
