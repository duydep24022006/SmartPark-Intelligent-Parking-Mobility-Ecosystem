package com.smartpark.modules.lot.dto.response;

public record VehicleCapacityItem(
        String vehicleType,
        int capacity,
        int reservationQuota,
        int present,
        int held,
        int available,
        long version
) {}
