package com.smartpark.modules.parking.service;

import com.smartpark.common.domain.VehicleType;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Cross-module read port exposing live present and active-hold counts per lot (SRS BE-02, BE-05).
 */
public interface ParkingOccupancyQueryPort {

    record OccupancyCounts(int present, int held) {
    }

    Map<VehicleType, OccupancyCounts> findOccupancyByLot(UUID lotId);

    default Map<UUID, Map<VehicleType, OccupancyCounts>> findOccupancyByLots(Collection<UUID> lotIds) {
        Map<UUID, Map<VehicleType, OccupancyCounts>> byLot = new LinkedHashMap<>();
        if (lotIds == null || lotIds.isEmpty()) {
            return byLot;
        }
        for (UUID lotId : lotIds) {
            if (lotId != null) {
                byLot.put(lotId, findOccupancyByLot(lotId));
            }
        }
        return byLot;
    }
}
