package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.lot.service.PartnerWorkspaceService;
import com.smartpark.modules.parking.dto.response.PartnerActivityReportDto;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;

@Service
public class PartnerActivityReportService {
    public static final ZoneId HANOI = ZoneId.of("Asia/Ho_Chi_Minh");
    private final JdbcTemplate db;
    private final TenantAuthorizationService authorization;
    private final PartnerWorkspaceService workspace;
    private final Clock clock;

    public PartnerActivityReportService(JdbcTemplate db, TenantAuthorizationService authorization,
            PartnerWorkspaceService workspace, Clock clock) {
        this.db = db; this.authorization = authorization; this.workspace = workspace; this.clock = clock;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PartnerActivityReportDto get(UUID lot, LocalDate from, LocalDate to) {
        var principal = authorization.requirePartnerLotAccess(lot, RoleName.OWNER, RoleName.MANAGER);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        validateDates(from, to, now.atZone(HANOI).toLocalDate());
        if (db.queryForList("""
                SELECT r.role FROM users u JOIN user_roles r ON r.user_id=u.id
                WHERE u.id=? AND u.status='ACTIVE' AND r.lot_id=? AND r.status='ACTIVE'
                  AND r.role IN ('OWNER','MANAGER')
                """, String.class, principal.userId(), lot).stream().map(RoleName::valueOf)
                .noneMatch(role -> principal.hasLotRole(lot, role))) throw new ApiException(ErrorCode.FORBIDDEN);
        if (!Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM lots WHERE id=?)", Boolean.class, lot)))
            throw new ApiException(ErrorCode.NOT_FOUND);

        Instant end = to.plusDays(1).atStartOfDay(HANOI).toInstant();
        if (end.isAfter(now)) end = now;
        Timestamp start = Timestamp.from(from.atStartOfDay(HANOI).toInstant()), finish = Timestamp.from(end);
        Map<LocalDate,long[]> counts = new TreeMap<>();
        Map<String,long[]> byType = new LinkedHashMap<>();
        for (LocalDate date=from; !date.isAfter(to); date=date.plusDays(1)) counts.put(date,new long[2]);
        for (VehicleType type: VehicleType.values()) byType.put(type.name(), new long[2]);
        // Count independently by actual recorded entry and completed exit timestamps.
        db.query("""
                SELECT activity_date,vehicle_type,sum(entries) entries,sum(exits) exits FROM (
                  SELECT (entry_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS activity_date,vehicle_type,count(*) entries,0::bigint exits
                  FROM parking_sessions WHERE lot_id=? AND status<>'CANCELLED' AND entry_at>=? AND entry_at<?
                  GROUP BY activity_date,vehicle_type
                  UNION ALL
                  SELECT (exit_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS activity_date,vehicle_type,0::bigint entries,count(*) exits
                  FROM parking_sessions WHERE lot_id=? AND status='COMPLETED' AND exit_at>=entry_at AND exit_at>=? AND exit_at<?
                  GROUP BY activity_date,vehicle_type
                ) events GROUP BY activity_date,vehicle_type
                """, rs -> {
            var day=counts.get(rs.getObject("activity_date",LocalDate.class));
            var type=byType.get(rs.getString("vehicle_type"));
            long entries=rs.getLong("entries"), exits=rs.getLong("exits");
            day[0]=Math.addExact(day[0],entries); day[1]=Math.addExact(day[1],exits);
            type[0]=Math.addExact(type[0],entries); type[1]=Math.addExact(type[1],exits);
        },lot,start,finish,lot,start,finish);
        var days=counts.entrySet().stream().map(e->new PartnerActivityReportDto.Day(e.getKey(),e.getValue()[0],e.getValue()[1])).toList();
        var vehicles=byType.entrySet().stream().map(e->new PartnerActivityReportDto.Vehicle(e.getKey(),e.getValue()[0],e.getValue()[1])).toList();

        var presence=db.queryForObject("""
                SELECT count(*) FILTER(WHERE status='ACTIVE') active,
                  count(*) FILTER(WHERE status='AWAITING_PAYMENT') awaiting,
                  count(*) FILTER(WHERE status='PAID') paid,
                  count(*) FILTER(WHERE status='EXCEPTION') exception,
                  count(*) FILTER(WHERE pricing_status='PENDING_CALCULATION') pending
                FROM parking_sessions WHERE lot_id=? AND status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')
                """,(rs,n)->new PartnerActivityReportDto.Presence(rs.getLong("active"),rs.getLong("awaiting"),
                rs.getLong("paid"),rs.getLong("exception"),rs.getLong("pending")),lot);
        long present=presence.active()+presence.awaitingPayment()+presence.paidWaitingExit()+presence.exception();
        var current=workspace.getCapacity(lot);
        long allHeld=db.queryForObject("SELECT count(*) FROM capacity_holds WHERE lot_id=? AND status='HELD' AND expires_at>?",
                Long.class,lot,Timestamp.from(current.computedAtUtc()));
        var details=current.byVehicleType();
        PartnerActivityReportDto.Capacity capacity=null;
        if (!details.isEmpty() && current.totalPresent()==present && current.totalHeld()==allHeld
                && current.totalCapacity()>=0 && current.totalAvailable()>=0 && current.totalAvailable()<=current.totalCapacity()
                && details.stream().mapToLong(c->c.capacity()).sum()==current.totalCapacity()
                && details.stream().mapToLong(c->c.present()).sum()==present
                && details.stream().mapToLong(c->c.held()).sum()==allHeld
                && details.stream().mapToLong(c->c.available()).sum()==current.totalAvailable())
            capacity=new PartnerActivityReportDto.Capacity(current.totalCapacity(),present,allHeld,current.totalAvailable(),current.computedAtUtc());

        // Payment rows only, exact same-lot session; never infer money from a session PAID marker.
        // Amounts are exact decimal strings, not JS floating-point revenue. Exclude unresolved refunds.
        var payments=db.query("""
                SELECT channel,count(*) records,sum(amount::numeric)::text amount FROM (
                  SELECT p.amount, CASE
                    WHEN p.provider='CASH' AND p.auth_method='CASH' AND EXISTS(
                      SELECT 1 FROM shifts sh WHERE sh.id=p.shift_id AND sh.lot_id=p.lot_id
                      AND p.paid_at>=sh.opened_at AND (sh.closed_at IS NULL OR p.paid_at<=sh.closed_at))
                    THEN 'CASH' WHEN p.provider='WALLET' AND p.auth_method IN ('PIN','ONE_TAP','BIOMETRIC')
                    THEN 'WALLET' ELSE 'OTHER' END channel
                  FROM payments p JOIN parking_sessions s ON s.id=p.session_id AND s.lot_id=p.lot_id
                  WHERE p.lot_id=? AND p.purpose='PARKING_FEE' AND p.status='PAID'
                    AND p.topup_order_id IS NULL AND p.resident_billing_item_id IS NULL
                    AND p.paid_at>=? AND p.paid_at<? AND p.paid_at>=s.entry_at
                    AND s.status<>'CANCELLED' AND s.pricing_status<>'PENDING_CALCULATION'
                    AND NOT EXISTS(SELECT 1 FROM refunds r WHERE r.payment_id=p.id AND r.status NOT IN ('REJECTED','FAILED'))
                ) scoped GROUP BY channel ORDER BY channel
                """,(rs,n)->new PartnerActivityReportDto.Payment(rs.getString("channel"),rs.getLong("records"),rs.getString("amount")),
                lot,start,finish);
        return new PartnerActivityReportDto(lot,from,to,now,days,vehicles,presence,capacity,payments,null,null);
    }

    static void validateDates(LocalDate from, LocalDate to, LocalDate today) {
        if (from==null || to==null || from.getYear()<1 || from.isAfter(to) || to.isAfter(today)
                || ChronoUnit.DAYS.between(from,to)>30) throw new ApiException(ErrorCode.VALIDATION_ERROR);
    }
}
