package com.smartpark.modules.residential.dto.response;

import java.time.LocalDate;
import java.util.UUID;

public record GoResidentBillDto(
        UUID id,
        UUID lotId,
        String lotName,
        String plate,
        LocalDate periodStart,
        LocalDate periodEnd,
        long amountVnd,
        String status
) {
}
