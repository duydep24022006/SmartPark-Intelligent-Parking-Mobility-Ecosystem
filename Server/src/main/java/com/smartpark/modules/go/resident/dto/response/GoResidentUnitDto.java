package com.smartpark.modules.go.resident.dto.response;

import java.util.UUID;

public record GoResidentUnitDto(
        UUID residentProfileId,
        UUID lotId,
        String lotName,
        String unitCode,
        String displayName,
        String status
) {
}
