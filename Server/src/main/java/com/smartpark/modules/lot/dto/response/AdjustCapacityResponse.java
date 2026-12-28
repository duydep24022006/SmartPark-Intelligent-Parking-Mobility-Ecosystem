package com.smartpark.modules.lot.dto.response;

import java.util.List;
import java.util.UUID;

public record AdjustCapacityResponse(
        UUID lotId,
        int oldTotalCapacity,
        int newTotalCapacity,
        List<VehicleCapacityItem> capacities
) {}
