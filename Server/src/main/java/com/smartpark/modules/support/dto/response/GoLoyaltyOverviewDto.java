package com.smartpark.modules.support.dto.response;

import java.util.List;

public record GoLoyaltyOverviewDto(
        String tier,
        int pointsBalance,
        int lifetimePoints,
        List<GoPromotionDto> activePromotions
) {
}
