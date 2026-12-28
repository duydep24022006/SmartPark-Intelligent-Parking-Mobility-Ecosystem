package com.smartpark.modules.lot.dto.request;

public record VehicleCapacityAdjustment(
        String vehicleType,
        int newCapacity,
        Integer newReservationQuota
) {}
