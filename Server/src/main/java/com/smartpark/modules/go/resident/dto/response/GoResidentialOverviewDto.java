package com.smartpark.modules.go.resident.dto.response;

import java.util.List;

public record GoResidentialOverviewDto(
        List<GoResidentUnitDto> units,
        List<GoResidentBillDto> bills
) {
}
