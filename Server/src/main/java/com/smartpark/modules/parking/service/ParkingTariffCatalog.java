package com.smartpark.modules.parking.service;

import com.smartpark.common.domain.VehicleType;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.ArrayList;
import java.util.Objects;
import java.util.UUID;

/**
 * Read-only tariff version prerequisite. Admission must call resolve with the actual
 * lot, vehicle class and confirmed entry instant inside its own transaction.
 * This does not publish a tariff, validate pricing rules or calculate a session fee.
 */
public final class ParkingTariffCatalog {
    private static final String ACTIVE_FILTER = """
            WHERE t.lot_id=? AND t.vehicle_type=? AND t.status='PUBLISHED'
              AND (t.effective_from IS NULL OR t.effective_from<=?)
              AND (t.effective_to IS NULL OR t.effective_to>?)
            """;
    private final JdbcTemplate jdbc;

    public ParkingTariffCatalog(JdbcTemplate jdbc) { this.jdbc=jdbc; }

    /** Metadata is immutable in memory; publication must enforce immutable persisted rules. */
    public record Version(UUID id, UUID lotId, VehicleType vehicleType, int version,
                          Instant effectiveFrom, Instant effectiveTo, int freeMinutes,
                          Long dailyCap, long lostTicketFee) {}

    public enum Failure { MISSING, AMBIGUOUS, UNSCHEDULED, INVALID_PIN }
    public static final class TimestampPrecisionException extends IllegalArgumentException {
        TimestampPrecisionException(){super("Tariff timestamps require exact PostgreSQL microsecond precision");}
    }
    static void requireMicrosecond(Instant value){
        Objects.requireNonNull(value);
        if(!value.equals(value.truncatedTo(ChronoUnit.MICROS)))throw new TimestampPrecisionException();
    }

    public static final class TariffUnavailable extends RuntimeException {
        private final Failure failure;
        TariffUnavailable(Failure failure) {super("Tariff version unavailable: "+failure);this.failure=failure;}
        public Failure failure() {return failure;}
    }

    /**
     * SRS UC31 chooses an effective date at publication. Null effective_from is
     * a legacy/unscheduled row, not a price guarantee. Null end is open-ended.
     * The effective interval is [from,to); overlapping candidates fail closed.
     */
    public Version resolve(UUID lotId, VehicleType vehicleType, Instant entryAt) {
        Objects.requireNonNull(lotId);Objects.requireNonNull(vehicleType);requireMicrosecond(entryAt);
        var rows=jdbc.query("""
                SELECT id,lot_id,vehicle_type,version,effective_from,effective_to,
                       free_minutes,daily_cap,lost_ticket_fee
                FROM tariffs t
                """+ACTIVE_FILTER, (rs,n)->map(rs),lotId,vehicleType.name(),Timestamp.from(entryAt),Timestamp.from(entryAt));
        return selectOne(rows);
    }

    private static Version selectOne(List<Version> rows) {
        if(rows.isEmpty())throw new TariffUnavailable(Failure.MISSING);
        if(rows.stream().anyMatch(v->v.effectiveFrom()==null))throw new TariffUnavailable(Failure.UNSCHEDULED);
        if(rows.size()!=1)throw new TariffUnavailable(Failure.AMBIGUOUS);
        return rows.getFirst();
    }

    /**
     * A previously admitted session stays pinned to the same version even after
     * that version is archived. Caller must supply the server-stored pin, never
     * an arbitrary client tariff ID. This is not a publication/immutability guard.
     */
    public Version loadPinned(UUID id,UUID lotId,VehicleType vehicleType,int version) {
        Objects.requireNonNull(id);Objects.requireNonNull(lotId);Objects.requireNonNull(vehicleType);
        var rows=jdbc.query("""
                SELECT id,lot_id,vehicle_type,version,effective_from,effective_to,
                       free_minutes,daily_cap,lost_ticket_fee
                FROM tariffs
                WHERE id=? AND lot_id=? AND vehicle_type=? AND version=?
                  AND status IN ('PUBLISHED','ARCHIVED') AND effective_from IS NOT NULL
                """,(rs,n)->map(rs),id,lotId,vehicleType.name(),version);
        if(rows.size()!=1)throw new TariffUnavailable(Failure.INVALID_PIN);
        return rows.getFirst();
    }

    /** Raw rule snapshot: validation belongs to the quote service, never to an implicit SQL fallback. */
    public record Rule(UUID id,String type,int dayMask,LocalTime startTime,LocalTime endTime,
                       Integer blockMinutes,long priceVnd,int priority,LocalDate holidayDate) {}
    public record QuoteSnapshot(Version version,List<Rule> rules) {
        public QuoteSnapshot { rules=List.copyOf(rules); }
    }

    public record ManagementSnapshot(Version version,String status,List<Rule> rules) {
        public ManagementSnapshot { rules=List.copyOf(rules); }
    }

    /** Version and all its rules are read from one PostgreSQL statement snapshot. */
    public QuoteSnapshot resolveWithRules(UUID lotId,VehicleType vehicleType,Instant entryAt) {
        Objects.requireNonNull(lotId);Objects.requireNonNull(vehicleType);requireMicrosecond(entryAt);
        var snapshots=readSnapshots(ACTIVE_FILTER,lotId,vehicleType.name(),Timestamp.from(entryAt),Timestamp.from(entryAt));
        Version selected=selectOne(snapshots.stream().map(ManagementSnapshot::version).toList());
        return new QuoteSnapshot(selected,snapshots.stream().filter(v->v.version().id().equals(selected.id())).findFirst().orElseThrow().rules());
    }

    public List<ManagementSnapshot> listForLot(UUID lotId) {
        Objects.requireNonNull(lotId);
        return readSnapshots("WHERE t.lot_id=? ORDER BY t.vehicle_type,t.version DESC,r.id",lotId);
    }

    public ManagementSnapshot findForLot(UUID lotId,UUID tariffId) {
        Objects.requireNonNull(lotId);Objects.requireNonNull(tariffId);
        var rows=readSnapshots("WHERE t.lot_id=? AND t.id=?",lotId,tariffId);
        if(rows.size()!=1)throw new TariffUnavailable(Failure.INVALID_PIN);
        return rows.getFirst();
    }

    private List<ManagementSnapshot> readSnapshots(String filter,Object...args) {
        var versions=new LinkedHashMap<UUID,Version>();
        var statuses=new LinkedHashMap<UUID,String>();
        var rules=new LinkedHashMap<UUID,List<Rule>>();
        jdbc.query("""
                SELECT t.id,t.lot_id,t.vehicle_type,t.version,t.status,t.effective_from,t.effective_to,
                       t.free_minutes,t.daily_cap,t.lost_ticket_fee,
                       r.id AS rule_id,r.rule_type,r.day_mask,r.start_time,r.end_time,
                       r.block_minutes,r.price,r.priority,r.holiday_date
                FROM tariffs t LEFT JOIN tariff_rules r ON r.tariff_id=t.id
                """+filter,rs->{
            Version version=map(rs);
            versions.putIfAbsent(version.id(),version);statuses.putIfAbsent(version.id(),rs.getString("status"));
            var list=rules.computeIfAbsent(version.id(),ignored->new ArrayList<>());
            UUID ruleId=rs.getObject("rule_id",UUID.class);
            if(ruleId!=null)list.add(new Rule(ruleId,rs.getString("rule_type"),rs.getInt("day_mask"),
                    rs.getObject("start_time",LocalTime.class),rs.getObject("end_time",LocalTime.class),
                    rs.getObject("block_minutes",Integer.class),rs.getLong("price"),rs.getInt("priority"),
                    rs.getObject("holiday_date",LocalDate.class)));
        },args);
        return versions.values().stream().map(v->new ManagementSnapshot(v,statuses.get(v.id()),rules.get(v.id()))).toList();
    }

    private static Version map(ResultSet rs) throws SQLException {
        Timestamp from=rs.getTimestamp("effective_from"),to=rs.getTimestamp("effective_to");
        return new Version(rs.getObject("id",UUID.class),rs.getObject("lot_id",UUID.class),
                VehicleType.valueOf(rs.getString("vehicle_type")),rs.getInt("version"),
                from==null?null:from.toInstant(),to==null?null:to.toInstant(),
                rs.getInt("free_minutes"),rs.getObject("daily_cap",Long.class),rs.getLong("lost_ticket_fee"));
    }
}