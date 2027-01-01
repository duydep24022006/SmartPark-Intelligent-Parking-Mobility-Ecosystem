package com.smartpark.modules.parking.service;

import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.dto.response.ReservationReminderSummaryDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

@Service
public class ReservationReminderService {
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService authorization;
    private final Clock clock;

    public ReservationReminderService(JdbcTemplate jdbc, TenantAuthorizationService authorization, Clock clock) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ReservationReminderSummaryDto get() {
        var principal = authorization.requireGoUser();
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        // Existing hold status/expiry index bounds this query to the next ten minutes.
        // Match the reservation and hold strictly; inconsistent records are not proof.
        return jdbc.queryForObject("""
                SELECT count(*) AS due_count, min(r.hold_until) AS earliest
                FROM capacity_holds h
                JOIN reservations r ON r.id = h.reservation_id AND r.lot_id = h.lot_id
                     AND r.vehicle_type = h.vehicle_type AND r.hold_until = h.expires_at
                JOIN lots l ON l.id = r.lot_id AND l.status = 'ACTIVE'
                WHERE h.status = 'HELD' AND h.expires_at > ? AND h.expires_at <= ?
                  AND r.status = 'CONFIRMED' AND r.user_id = ?
                """, (rs, row) -> {
            var earliest = rs.getTimestamp("earliest");
            return new ReservationReminderSummaryDto(now, rs.getLong("due_count"),
                    earliest == null ? null : earliest.toInstant());
        }, Timestamp.from(now), Timestamp.from(now.plus(10, ChronoUnit.MINUTES)), principal.userId());
    }
}
