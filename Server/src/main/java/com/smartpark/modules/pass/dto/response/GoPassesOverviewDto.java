package com.smartpark.modules.pass.dto.response;

import java.util.List;

public record GoPassesOverviewDto(
        List<MyMonthlyPassDto> myPasses,
        List<AvailablePassPlanDto> availablePlans
) {
}
