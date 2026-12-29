package com.smartpark.modules.lot.dto.response;

import java.util.UUID;

public record KycVehicleItemDto(
        UUID vehicleId,
        String smartId,
        String ownerName,
        String plate,
        String vehicleType,
        boolean verified,
        String status
) {
}
