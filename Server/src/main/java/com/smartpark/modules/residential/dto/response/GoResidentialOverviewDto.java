package com.smartpark.modules.residential.dto.response;

import java.util.List;

public record GoResidentialOverviewDto(
        List<GoResidentUnitDto> units,
        List<GoResidentBillDto> bills
) {
}
