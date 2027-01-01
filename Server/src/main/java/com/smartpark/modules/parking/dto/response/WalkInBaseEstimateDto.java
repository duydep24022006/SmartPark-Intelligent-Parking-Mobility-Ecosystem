package com.smartpark.modules.parking.dto.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.VehicleType;
import java.time.Instant;
import java.util.UUID;

/** A provisional base component, not a payable quote, receipt, or gate authority. */
public record WalkInBaseEstimateDto(
        UUID sessionId, UUID lotId, VehicleType vehicleType, UUID tariffId, int tariffVersion,
        Instant entryAt, Instant quoteAt, Instant expiresAt, int blockMinutes, long blockPriceVnd,
        long baseAmountVnd, String basis, ParkingPricingStatus pricingStatus,
        @JsonInclude(JsonInclude.Include.ALWAYS) Long totalFee, boolean paymentAuthorized, boolean exitAuthorized) {}
