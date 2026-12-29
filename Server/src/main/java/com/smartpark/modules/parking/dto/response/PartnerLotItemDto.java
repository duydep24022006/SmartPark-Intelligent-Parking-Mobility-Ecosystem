package com.smartpark.modules.parking.dto.response;

import java.util.UUID;

public record PartnerLotItemDto(
        UUID id,
        String name,
        String address,
        double latitude,
        double longitude,
        String lotType,
        String operatingMode,
        String uiPreset,
        long configVersion,
        int capacity,
        int present,
        int held,
        int available
) {
}
