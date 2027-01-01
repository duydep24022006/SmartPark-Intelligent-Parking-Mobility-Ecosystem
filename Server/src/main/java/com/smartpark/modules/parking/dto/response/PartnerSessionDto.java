package com.smartpark.modules.parking.dto.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.smartpark.common.domain.ParkingPricingStatus;
import java.time.Instant;
import java.util.UUID;

public record PartnerSessionDto(
        UUID id,
        UUID lotId,
        String plate,
        String vehicleType,
        String customerName,
        String smartId,
        Instant entryAt,
        Instant paidAt,
        Instant exitAt,
        @JsonInclude(JsonInclude.Include.ALWAYS) Long totalFee,
        ParkingPricingStatus pricingStatus,
        String status,
        String parkingNote,
        @JsonInclude(JsonInclude.Include.ALWAYS) String ticketQrCode,
        boolean theftLocked,
        boolean requiresSmartPassQr,
        boolean exitQrVerified,
        boolean walkInPricing
) {
}
