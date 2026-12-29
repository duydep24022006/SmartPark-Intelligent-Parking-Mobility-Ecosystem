package com.smartpark.modules.parking.dto.response;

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
        long totalFee,
        String status,
        String parkingNote,
        String ticketQrCode,
        boolean theftLocked,
        boolean requiresSmartPassQr,
        boolean exitQrVerified
) {
}
