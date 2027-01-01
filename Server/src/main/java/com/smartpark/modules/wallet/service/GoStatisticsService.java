package com.smartpark.modules.wallet.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.wallet.dto.response.GoStatisticsDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;

@Service
public class GoStatisticsService {
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService authorization;
    private final Clock clock;

    public GoStatisticsService(JdbcTemplate jdbc, TenantAuthorizationService authorization, Clock clock) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.clock = clock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public GoStatisticsDto get(String period) {
        var userId = authorization.requireGoUser().userId();
        int days = switch (period) {
            case "7D" -> 7;
            case "30D" -> 30;
            case "90D" -> 90;
            default -> throw new ApiException(ErrorCode.VALIDATION_ERROR);
        };
        var now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        var from = now.atZone(VN).toLocalDate().minusDays(days - 1L).atStartOfDay(VN).toInstant();
        var start = Timestamp.from(from);
        var end = Timestamp.from(now);

        // Different event dates; an exit may belong to a session that started before the report.
        var activity = jdbc.queryForObject("""
                SELECT count(*) FILTER (WHERE entry_at >= ? AND entry_at < ?) AS entries,
                       count(*) FILTER (WHERE status = 'COMPLETED' AND exit_at >= ? AND exit_at < ?) AS exits
                FROM parking_sessions
                WHERE user_id = ?
                  AND status IN ('ACTIVE','AWAITING_PAYMENT','PAID','COMPLETED')
                  AND (exit_at IS NULL OR exit_at >= entry_at)
                  AND (status <> 'COMPLETED' OR exit_at IS NOT NULL)
                  AND ((entry_at >= ? AND entry_at < ?) OR (exit_at >= ? AND exit_at < ?))
                """, (rs, n) -> new long[]{rs.getLong("entries"), rs.getLong("exits")},
                start, end, start, end, userId, start, end, start, end);
        var reservations = jdbc.queryForObject("""
                SELECT count(*) FILTER (WHERE status='PENDING') AS pending,
                       count(*) FILTER (WHERE status='CONFIRMED' AND hold_until>?) AS confirmed,
                       count(*) FILTER (WHERE status='CHECKED_IN') AS checked_in,
                       count(*) FILTER (WHERE status='CANCELLED') AS cancelled,
                       count(*) FILTER (WHERE status='EXPIRED' OR (status='CONFIRMED' AND hold_until<=?)) AS expired,
                       count(*) FILTER (WHERE status='NO_SHOW') AS no_show
                FROM reservations WHERE user_id=? AND created_at>=? AND created_at<?
                """, (rs,n)->new GoStatisticsDto.ReservationCounts(rs.getLong("pending"),rs.getLong("confirmed"),
                rs.getLong("checked_in"),rs.getLong("cancelled"),rs.getLong("expired"),rs.getLong("no_show")),
                end,end,userId,start,end);

        // Ledger movements, not total spending. Never combine payments/refunds and linked ledger rows,
        // or add CREDIT disbursement/repayment to MAIN movements (that would double count).
        // Numeric casts before negation handle even the minimum BIGINT safely.
        var wallets = jdbc.query("""
                SELECT
                  coalesce(sum(t.delta::numeric) FILTER (WHERE t.balance_type='MAIN' AND t.delta>0),0)::text AS main_in,
                  coalesce(sum(-t.delta::numeric) FILTER (WHERE t.balance_type='MAIN' AND t.delta<0),0)::text AS main_out,
                  coalesce(sum(t.delta::numeric) FILTER (WHERE t.balance_type='BONUS' AND t.delta>0),0)::text AS bonus_in,
                  coalesce(sum(-t.delta::numeric) FILTER (WHERE t.balance_type='BONUS' AND t.delta<0),0)::text AS bonus_out,
                  coalesce(sum(t.delta::numeric) FILTER (WHERE t.balance_type='CREDIT' AND t.delta>0),0)::text AS credit_in,
                  coalesce(sum(-t.delta::numeric) FILTER (WHERE t.balance_type='CREDIT' AND t.delta<0),0)::text AS credit_out
                FROM wallets w LEFT JOIN wallet_transactions t
                  ON t.wallet_id=w.id AND t.created_at>=? AND t.created_at<?
                WHERE w.user_id=? GROUP BY w.id
                """, (rs,n)->new GoStatisticsDto.WalletMovement(rs.getString("main_in"),rs.getString("main_out"),
                rs.getString("bonus_in"),rs.getString("bonus_out"),rs.getString("credit_in"),rs.getString("credit_out")),
                start,end,userId);
        return new GoStatisticsDto(period, from, now, activity[0], activity[1], reservations,
                wallets.isEmpty() ? null : wallets.getFirst());
    }
}
