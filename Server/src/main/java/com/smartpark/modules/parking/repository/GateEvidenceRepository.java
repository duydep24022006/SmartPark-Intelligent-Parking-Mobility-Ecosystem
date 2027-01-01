package com.smartpark.modules.parking.repository;

import com.smartpark.common.security.SmartParkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public class GateEvidenceRepository {
    private final JdbcTemplate jdbc;
    private final WalkInEvidenceClaimRepository preEntry;
    // Held only inside short DB transactions, never around HTTP.
    private static final long QUOTA_LOCK = 7291501501L;
    private static final long READ_BUDGET_LOCK = 7291501502L;
    private static final String EXPIRY = """
        LEAST(i.captured_at + interval '90 days', GREATEST(i.delete_after,
            COALESCE((SELECT max(CASE WHEN t.status = 'CLOSED' AND t.closed_at IS NOT NULL
                                      THEN t.closed_at + interval '7 days'
                                      ELSE i.captured_at + interval '90 days' END)
                      FROM support_tickets t
                      WHERE t.session_id=e.session_id OR t.payment_id IN
                            (SELECT p.id FROM payments p WHERE p.session_id=e.session_id)), i.delete_after),
            CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.session_id=e.session_id AND p.status='DISPUTED')
                 THEN i.captured_at + interval '90 days' ELSE i.delete_after END))
        """;
    private static final String SELECT = """
        SELECT e.image_id,e.lot_id,e.session_id,e.gate_id,e.direction,e.request_id,e.byte_count,
               e.content_sha256,e.state,e.lease_id,e.lease_until,i.storage_key,i.captured_at,i.deleted_at,
        """ + EXPIRY + " AS effective_expiry FROM gate_evidence e JOIN images i ON i.id=e.image_id ";
    public record Event(UUID gateId, Instant eventAt, int retentionDays) {}
    public record Row(UUID imageId, UUID lotId, UUID sessionId, UUID gateId, String direction,
                      UUID requestId, int bytes, String sha, String state, UUID leaseId,
                      Instant leaseUntil, String key, Instant capturedAt, Instant expiresAt, Instant deletedAt) {}

    private static final RowMapper<Row> MAPPER = (rs, n) -> new Row(
            rs.getObject("image_id", UUID.class), rs.getObject("lot_id", UUID.class),
            rs.getObject("session_id", UUID.class), rs.getObject("gate_id", UUID.class),
            rs.getString("direction"), rs.getObject("request_id", UUID.class), rs.getInt("byte_count"),
            rs.getString("content_sha256"), rs.getString("state"), rs.getObject("lease_id", UUID.class),
            rs.getTimestamp("lease_until") == null ? null : rs.getTimestamp("lease_until").toInstant(),
            rs.getString("storage_key"), rs.getTimestamp("captured_at").toInstant(),
            rs.getTimestamp("effective_expiry").toInstant(),
            rs.getTimestamp("deleted_at")==null?null:rs.getTimestamp("deleted_at").toInstant());

    public GateEvidenceRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; this.preEntry=new WalkInEvidenceClaimRepository(jdbc); }
    public WalkInEvidenceClaimRepository preEntry(){return preEntry;}

    public boolean liveAccess(SmartParkPrincipal p, UUID lot, Instant now) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM users u
                JOIN auth_sessions a ON a.user_id=u.id
                JOIN user_roles r ON r.user_id=u.id
                WHERE u.id=? AND u.status='ACTIVE' AND a.id=? AND a.portal='PARTNER'
                AND a.revoked_at IS NULL AND a.rotated_at IS NULL AND a.expires_at>?
                AND r.lot_id=? AND r.status='ACTIVE' AND r.role IN ('OWNER','MANAGER','GUARD'))
            """, Boolean.class, p.userId(), p.authSessionId(), Timestamp.from(now), lot));
    }

    public boolean sessionExists(UUID lot, UUID session) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM parking_sessions WHERE id=? AND lot_id=?)",
                Boolean.class, session, lot));
    }

    public Optional<Event> event(UUID lot, UUID session, String direction) {
        // No client-selected gate or event timestamp. The direction-specific FK also binds final metadata.
        String sql = """
            SELECT CASE WHEN ?='ENTRY' THEN s.entry_gate_id ELSE s.exit_gate_id END AS gate,
                   CASE WHEN ?='ENTRY' THEN s.entry_at ELSE s.exit_at END AS event_at,
                   l.image_retention_days
            FROM parking_sessions s JOIN lots l ON l.id=s.lot_id
            WHERE s.id=? AND s.lot_id=? AND
                  ((?='ENTRY' AND s.status IN ('ACTIVE','AWAITING_PAYMENT','PAID','COMPLETED','EXCEPTION'))
                   OR (?='EXIT' AND s.status='COMPLETED' AND s.exit_gate_id IS NOT NULL AND s.exit_at IS NOT NULL))
            """;
        return jdbc.query(sql, (rs, n) -> new Event(rs.getObject("gate", UUID.class),
                rs.getTimestamp("event_at").toInstant(), rs.getInt("image_retention_days")),
                direction,direction,session,lot,direction,direction).stream().findFirst();
    }

    public void lockQuota() { jdbc.query("SELECT pg_advisory_xact_lock(?)", rs -> null, QUOTA_LOCK); }
    public void lockReadBudget() { jdbc.query("SELECT pg_advisory_xact_lock(?)", rs -> null, READ_BUDGET_LOCK); }
    public long reservedBytes() {
        return jdbc.queryForObject("""
                SELECT COALESCE(sum(byte_count),0) FROM (
                    SELECT byte_count FROM gate_evidence WHERE state<>'DELETED'
                    UNION ALL SELECT byte_count FROM walk_in_entry_evidence_claims WHERE state NOT IN ('ATTACHED','DELETED')
                ) counted
                """,Long.class);
    }

    public long uploadCount(UUID lot, UUID actor, Instant since) {
        return jdbc.queryForObject("""
            SELECT count(*) FROM (
                SELECT e.image_id FROM gate_evidence e JOIN images i ON i.id=e.image_id
                WHERE e.lot_id=? AND i.captured_by=? AND i.captured_at>=?
                UNION ALL SELECT image_id FROM walk_in_entry_evidence_claims
                WHERE lot_id=? AND actor_id=? AND captured_at>=? AND state<>'ATTACHED'
            ) counted
            """, Long.class, lot, actor, Timestamp.from(since),lot,actor,Timestamp.from(since));
    }

    public long lotUploadCount(UUID lot, Instant since) {
        return jdbc.queryForObject("""
            SELECT count(*) FROM (
                SELECT e.image_id FROM gate_evidence e JOIN images i ON i.id=e.image_id
                WHERE e.lot_id=? AND i.captured_at>=?
                UNION ALL SELECT image_id FROM walk_in_entry_evidence_claims
                WHERE lot_id=? AND captured_at>=? AND state<>'ATTACHED'
            ) counted
            """, Long.class, lot, Timestamp.from(since),lot,Timestamp.from(since));
    }

    public Optional<Row> direction(UUID lot, UUID session, String direction, boolean lock) {
        return jdbc.query(SELECT + " WHERE e.lot_id=? AND e.session_id=? AND e.direction=?"
                + (lock ? " FOR UPDATE OF e" : ""), MAPPER, lot, session, direction).stream().findFirst();
    }

    public Optional<Row> byId(UUID lot, UUID session, UUID image, boolean lock) {
        return jdbc.query(SELECT + " WHERE e.lot_id=? AND e.session_id=? AND e.image_id=? AND i.deleted_at IS NULL"
                + (lock ? " FOR UPDATE OF e" : ""), MAPPER, lot, session, image).stream().findFirst();
    }

    public boolean intentExists(UUID lot, UUID request) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                """
                SELECT EXISTS(SELECT 1 FROM gate_evidence WHERE lot_id=? AND request_id=?
                    UNION ALL SELECT 1 FROM walk_in_entry_evidence_claims WHERE lot_id=? AND request_id=?)
                """, Boolean.class, lot, request,lot,request));
    }

    public List<Row> list(UUID lot, UUID session, Instant now) {
        return jdbc.query(SELECT + " WHERE e.lot_id=? AND e.session_id=? AND e.state='READY' AND i.deleted_at IS NULL AND "
                + EXPIRY + ">? ORDER BY e.direction", MAPPER, lot, session, Timestamp.from(now));
    }

    /** Recorded metadata only, for physically present sessions. No storage read. */
    public record EntryCoverage(long retainedReady,long reserved,long unavailable,long noAssociation) {}

    public EntryCoverage entryCoverage(UUID lot,Instant now) {
        return jdbc.queryForObject("""
                SELECT count(*) FILTER(WHERE e.state='READY' AND i.deleted_at IS NULL AND
                """+EXPIRY+"""
                > ?) AS ready,
                    count(*) FILTER(WHERE e.state='RESERVED' AND i.deleted_at IS NULL AND
                """+EXPIRY+"""
                > ?) AS reserved,
                    count(*) FILTER(WHERE e.image_id IS NOT NULL) AS associated,
                    count(*) FILTER(WHERE e.image_id IS NULL) AS none
                FROM parking_sessions s LEFT JOIN gate_evidence e ON e.session_id=s.id AND e.lot_id=s.lot_id AND e.direction='ENTRY'
                LEFT JOIN images i ON i.id=e.image_id
                WHERE s.lot_id=? AND s.status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')
                """,(rs,n)->new EntryCoverage(rs.getLong("ready"),rs.getLong("reserved"),
                    rs.getLong("associated")-rs.getLong("ready")-rs.getLong("reserved"),rs.getLong("none")),
                Timestamp.from(now),Timestamp.from(now),lot);
    }

    public void reserve(UUID image, UUID lot, UUID session, UUID actor, String direction, UUID gate,
                        UUID request, String key, byte[] bytes, String sha, Instant now, Instant expires) {
        jdbc.update("""
            INSERT INTO images(id,lot_id,session_id,captured_by,source,storage_key,captured_at,delete_after)
            VALUES(?,?,?,?,?,?,?,?)
            """, image,lot,session,actor,"GATE_"+direction,key,Timestamp.from(now),Timestamp.from(expires));
        jdbc.update("""
            INSERT INTO gate_evidence(image_id,lot_id,session_id,gate_id,direction,request_id,byte_count,content_sha256,state)
            VALUES(?,?,?,?,?,?,?,?,'RESERVED')
            """,image,lot,session,gate,direction,request,bytes.length,sha);
    }

    public int lease(UUID image, UUID lease, Instant until, Instant now) {
        return jdbc.update("""
            UPDATE gate_evidence SET lease_id=?,lease_until=?
            WHERE image_id=? AND state='RESERVED' AND (lease_until IS NULL OR lease_until<=?)
              AND EXISTS(SELECT 1 FROM images i WHERE i.id=gate_evidence.image_id AND i.deleted_at IS NULL)
            """, lease, Timestamp.from(until), image, Timestamp.from(now));
    }

    public int ready(UUID image, UUID lease, Instant now) {
        return jdbc.update("""
            UPDATE gate_evidence SET state='READY',lease_id=NULL,lease_until=NULL
            WHERE image_id=? AND state='RESERVED' AND lease_id=? AND lease_until>?
              AND EXISTS(SELECT 1 FROM images i WHERE i.id=gate_evidence.image_id AND i.deleted_at IS NULL)
            """, image, lease, Timestamp.from(now));
    }

    public long dailyReadBytes(Instant since) {
        return jdbc.queryForObject("""
            SELECT COALESCE(sum((after_data->>'bytes')::bigint),0) FROM audit_logs
            WHERE action IN ('GATE_EVIDENCE_VIEW','GATE_EVIDENCE_VERIFY') AND created_at>=?
            """,Long.class,Timestamp.from(since));
    }
    public long dailyReadCount(UUID actor, Instant since) {
        return jdbc.queryForObject("""
            SELECT count(*) FROM audit_logs WHERE action IN ('GATE_EVIDENCE_VIEW','GATE_EVIDENCE_VERIFY') AND actor_id=? AND created_at>=?
            """,Long.class,actor,Timestamp.from(since));
    }
    public long lotDailyReadCount(UUID lot, Instant since) {
        return jdbc.queryForObject("""
            SELECT count(*) FROM audit_logs WHERE action IN ('GATE_EVIDENCE_VIEW','GATE_EVIDENCE_VERIFY') AND lot_id=? AND created_at>=?
            """,Long.class,lot,Timestamp.from(since));
    }

    public Optional<Row> claimCleanup(Instant now, UUID lease, Instant until) {
        // The claim is the expiry cutoff: existing linked complaints are included atomically.
        // Later complaints cannot resurrect claimed/deleted evidence. No HTTP inside this transaction.
        jdbc.execute("SET LOCAL lock_timeout = '500ms'");
        jdbc.execute("SET LOCAL statement_timeout = '3s'");
        jdbc.execute("LOCK TABLE support_tickets,payments IN SHARE MODE");
        var rows = jdbc.query(SELECT + """
            WHERE e.state IN ('RESERVED','READY','DELETING') AND
                  (e.lease_until IS NULL OR e.lease_until<=?) AND
                  (e.state='DELETING' OR (
                     i.delete_after<=? AND
            """ + EXPIRY + "<=?)) ORDER BY i.delete_after LIMIT 1 FOR UPDATE OF e SKIP LOCKED",
                MAPPER,Timestamp.from(now.minusSeconds(60)),Timestamp.from(now),Timestamp.from(now));
        if (rows.isEmpty()) return Optional.empty();
        var row = rows.getFirst();
        jdbc.update("UPDATE gate_evidence SET state='DELETING',lease_id=?,lease_until=? WHERE image_id=?",
                lease,Timestamp.from(until),row.imageId());
        return Optional.of(row);
    }

    public int deleted(UUID image, UUID lease, Instant now) {
        int changed = jdbc.update("""
            UPDATE gate_evidence SET state='DELETED',lease_id=NULL,lease_until=NULL
            WHERE image_id=? AND lease_id=? AND state='DELETING'
            """, image, lease);
        if (changed == 1) jdbc.update("UPDATE images SET deleted_at=? WHERE id=? AND deleted_at IS NULL",
                Timestamp.from(now),image);
        return changed;
    }
}
