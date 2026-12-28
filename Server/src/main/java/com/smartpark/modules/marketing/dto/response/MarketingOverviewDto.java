package com.smartpark.modules.marketing.dto.response;

import java.util.List;

public record MarketingOverviewDto(
        long activeCampaigns,
        long goldPlusMembers,
        long totalLoyaltyPoints,
        long vouchersIssued,
        List<CampaignDto> campaigns,
        List<LoyaltyMemberDto> loyaltyMembers
) {}
