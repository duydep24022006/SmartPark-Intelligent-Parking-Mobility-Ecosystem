package com.smartpark.modules.parking.repository;

import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.service.ParkingOccupancyQueryPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Real PostgreSQL occupancy query implementation (SRS BR-V3-01, BE-05).
 * present = active/awaiting_payment/paid/exception sessions; held = non-expired HELD capacity_holds.
 */
@Component
public class ParkingOccupancyQueryAdapter implements ParkingOccupancyQueryPort {

    private final JdbcTemplate jdbcTemplate;
    private final Clock clock;

    public ParkingOccupancyQueryAdapter(JdbcTemplate jdbcTemplate, Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.clock = clock;
    }

    @Override
    public Map<VehicleType, OccupancyCounts> findOccupancyByLot(UUID lotId) {
        if (lotId == null) {
            return Map.of();
        }
        Map<VehicleType, Integer> presentMap = new EnumMap<>(VehicleType.class);
        Map<VehicleType, Integer> heldMap = new EnumMap<>(VehicleType.class);

        jdbcTemplate.query(
                """
                SELECT vehicle_type, COUNT(*) AS cnt
                FROM parking_sessions
                WHERE lot_id = ?
                  AND status IN ('ACTIVE', 'AWAITING_PAYMENT', 'PAID', 'EXCEPTION')
                GROUP BY vehicle_type
                """,
                rs -> {
                    VehicleType type = VehicleType.valueOf(rs.getString("vehicle_type"));
                    presentMap.put(type, rs.getInt("cnt"));
                },
                lotId
        );

        Timestamp now = Timestamp.from(clock.instant());
        jdbcTemplate.query(
                """
                SELECT vehicle_type, COUNT(*) AS cnt
                FROM capacity_holds
                WHERE lot_id = ?
                  AND status = 'HELD'
                  AND expires_at > ?
                GROUP BY vehicle_type
                """,
                rs -> {
                    VehicleType type = VehicleType.valueOf(rs.getString("vehicle_type"));
                    heldMap.put(type, rs.getInt("cnt"));
                },
                lotId,
                now
        );

        Map<VehicleType, OccupancyCounts> result = new EnumMap<>(VehicleType.class);
        for (VehicleType vt : VehicleType.values()) {
            int present = presentMap.getOrDefault(vt, 0);
            int held = heldMap.getOrDefault(vt, 0);
            if (present > 0 || held > 0) {
                result.put(vt, new OccupancyCounts(present, held));
            }
        }
        return result;
    }

    @Override
    public Map<UUID, Map<VehicleType, OccupancyCounts>> findOccupancyByLots(Collection<UUID> lotIds) {
        if (lotIds == null || lotIds.isEmpty()) {
            return Map.of();
        }
        List<UUID> distinctIds = lotIds.stream().filter(id -> id != null).distinct().toList();
        if (distinctIds.isEmpty()) {
            return Map.of();
        }
        if (distinctIds.size() == 1) {
            UUID singleLotId = distinctIds.getFirst();
            return Map.of(singleLotId, findOccupancyByLot(singleLotId));
        }

        String placeholders = String.join(",", Collections.nCopies(distinctIds.size(), "?"));
        Map<UUID, Map<VehicleType, Integer>> presentByLot = new LinkedHashMap<>();
        Map<UUID, Map<VehicleType, Integer>> heldByLot = new LinkedHashMap<>();

        jdbcTemplate.query(
                """
                SELECT lot_id, vehicle_type, COUNT(*) AS cnt
                FROM parking_sessions
                WHERE lot_id IN (""" + placeholders + """
                )
                  AND status IN ('ACTIVE', 'AWAITING_PAYMENT', 'PAID', 'EXCEPTION')
                GROUP BY lot_id, vehicle_type
                """,
                rs -> {
                    UUID lotId = (UUID) rs.getObject("lot_id");
                    VehicleType type = VehicleType.valueOf(rs.getString("vehicle_type"));
                    presentByLot.computeIfAbsent(lotId, k -> new EnumMap<>(VehicleType.class))
                            .put(type, rs.getInt("cnt"));
                },
                distinctIds.toArray()
        );

        Timestamp now = Timestamp.from(clock.instant());
        List<Object> holdParams = new ArrayList<>(distinctIds.size() + 1);
        holdParams.addAll(distinctIds);
        holdParams.add(now);

        jdbcTemplate.query(
                """
                SELECT lot_id, vehicle_type, COUNT(*) AS cnt
                FROM capacity_holds
                WHERE lot_id IN (""" + placeholders + """
                )
                  AND status = 'HELD'
                  AND expires_at > ?
                GROUP BY lot_id, vehicle_type
                """,
                rs -> {
                    UUID lotId = (UUID) rs.getObject("lot_id");
                    VehicleType type = VehicleType.valueOf(rs.getString("vehicle_type"));
                    heldByLot.computeIfAbsent(lotId, k -> new EnumMap<>(VehicleType.class))
                            .put(type, rs.getInt("cnt"));
                },
                holdParams.toArray()
        );

        Map<UUID, Map<VehicleType, OccupancyCounts>> result = new LinkedHashMap<>();
        for (UUID lotId : distinctIds) {
            Map<VehicleType, Integer> presentMap = presentByLot.getOrDefault(lotId, Map.of());
            Map<VehicleType, Integer> heldMap = heldByLot.getOrDefault(lotId, Map.of());
            Map<VehicleType, OccupancyCounts> perLot = new EnumMap<>(VehicleType.class);
            for (VehicleType vt : VehicleType.values()) {
                int present = presentMap.getOrDefault(vt, 0);
                int held = heldMap.getOrDefault(vt, 0);
                if (present > 0 || held > 0) {
                    perLot.put(vt, new OccupancyCounts(present, held));
                }
            }
            result.put(lotId, perLot);
        }
        return result;
    }
}
