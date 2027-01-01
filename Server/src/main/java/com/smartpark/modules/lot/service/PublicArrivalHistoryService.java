package com.smartpark.modules.lot.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.modules.lot.dto.response.ArrivalHistoryDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
public class PublicArrivalHistoryService {
    private static final ZoneId VIETNAM = ZoneId.of("Asia/Ho_Chi_Minh");
    private final JdbcTemplate jdbc;
    private final Clock clock;

    public PublicArrivalHistoryService(JdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Transactional(readOnly = true)
    public ArrivalHistoryDto get(UUID lotId, String vehicleType, String hour) {
        if (!("CAR".equals(vehicleType) || "MOTORBIKE".equals(vehicleType))
                || hour == null || !hour.matches("0|[1-9]|1[0-9]|2[0-3]")) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        }
        int localHour = Integer.parseInt(hour);
        LocalDate today = LocalDate.now(clock.withZone(VIETNAM));
        List<Object> args = new ArrayList<>();
        // Exactly four previous same-weekday windows, not today, no arbitrary dates.
        for (int week = 1; week <= 4; week++) {
            var start = today.minusWeeks(week).atTime(localHour, 0).atZone(VIETNAM);
            args.add(Timestamp.from(start.toInstant()));
            args.add(Timestamp.from(start.plusHours(1).toInstant()));
        }
        args.add(vehicleType);
        args.add(lotId);

        // The existing (lot_id, entry_at) index bounds each range. A cap of 50
        // qualifying rows per window is sufficient for the largest count band.
        return jdbc.query("""
                WITH windows(start_at, end_at) AS (
                    VALUES (?::timestamptz, ?::timestamptz), (?::timestamptz, ?::timestamptz),
                           (?::timestamptz, ?::timestamptz), (?::timestamptz, ?::timestamptz)
                )
                SELECT count(*) FILTER (WHERE sampled.n > 0) AS qualifying_weeks,
                       coalesce(sum(sampled.n), 0) AS arrivals
                FROM lots l
                CROSS JOIN windows w
                CROSS JOIN LATERAL (
                    SELECT count(*) AS n
                    FROM (
                        SELECT 1 FROM parking_sessions s
                        WHERE s.lot_id = l.id AND s.entry_at >= w.start_at AND s.entry_at < w.end_at
                          AND s.vehicle_type = ?
                          AND s.status IN ('ACTIVE','AWAITING_PAYMENT','PAID','COMPLETED')
                          AND (s.exit_at IS NULL OR s.exit_at >= s.entry_at)
                          AND (s.status <> 'COMPLETED' OR s.exit_at IS NOT NULL)
                        LIMIT 50
                    ) matched
                ) sampled
                WHERE l.id = ? AND l.status = 'ACTIVE' AND l.lot_type = 'PUBLIC'
                GROUP BY l.id
                """, rs -> {
            if (!rs.next()) throw new ApiException(ErrorCode.NOT_FOUND);
            long weeks = rs.getLong("qualifying_weeks");
            long total = rs.getLong("arrivals");
            if (weeks < 3 || total < 10) {
                return new ArrivalHistoryDto(ArrivalHistoryDto.Status.INSUFFICIENT_DATA, null);
            }
            var band = total < 25 ? ArrivalHistoryDto.CountBand.FROM_10_TO_24
                    : total < 50 ? ArrivalHistoryDto.CountBand.FROM_25_TO_49
                    : ArrivalHistoryDto.CountBand.AT_LEAST_50;
            return new ArrivalHistoryDto(ArrivalHistoryDto.Status.RECORDED, band);
        }, args.toArray());
    }
}
