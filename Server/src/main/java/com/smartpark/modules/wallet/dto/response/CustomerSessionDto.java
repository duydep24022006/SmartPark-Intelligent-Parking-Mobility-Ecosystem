package com.smartpark.modules.wallet.dto.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.smartpark.common.domain.ParkingPricingStatus;
import java.time.Instant;
import java.util.UUID;

public record CustomerSessionDto(
        UUID id,
        UUID lotId,
        String lotName,
        String plate,
        String vehicleType,
        Instant entryAt,
        Instant paidAt,
        Instant exitAt,
        @JsonInclude(JsonInclude.Include.ALWAYS) Long totalFee,
        ParkingPricingStatus pricingStatus,
        String status,
        String parkingNote
) {
}
