package com.smartpark.modules.parking.repository;

import com.smartpark.common.security.SmartParkPrincipal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.Optional;

/** Internal pre-entry claim persistence. No object-store calls inside transactions. */
public final class WalkInEvidenceClaimRepository {
    private final JdbcTemplate jdbc;
    WalkInEvidenceClaimRepository(JdbcTemplate jdbc){this.jdbc=jdbc;}
    public record Row(UUID image,UUID lot,UUID gate,UUID actor,UUID authSession,UUID request,String plate,String type,
                      int bytes,String sha,Instant captured,Instant expires,String state,UUID lease,Instant leaseUntil,
                      UUID attachedSession){
        public String key(){return "gate-v1/"+image+".jpg";}
    }
    private static final RowMapper<Row> MAPPER=(r,n)->new Row(r.getObject("image_id",UUID.class),r.getObject("lot_id",UUID.class),
            r.getObject("gate_id",UUID.class),r.getObject("actor_id",UUID.class),r.getObject("auth_session_id",UUID.class),
            r.getObject("request_id",UUID.class),r.getString("plate_normalized"),r.getString("vehicle_type"),
            r.getInt("byte_count"),r.getString("content_sha256"),instant(r.getTimestamp("captured_at")),
            instant(r.getTimestamp("expires_at")),r.getString("state"),r.getObject("lease_id",UUID.class),
            instant(r.getTimestamp("lease_until")),r.getObject("attached_session_id",UUID.class));
    private static Instant instant(Timestamp t){return t==null?null:t.toInstant();}
    private static Timestamp stamp(Instant t){return Timestamp.from(t);}
    public Object transactionResource(){
        Object resource=TransactionSynchronizationManager.getResource(jdbc.getDataSource());
        if(!TransactionSynchronizationManager.isActualTransactionActive()||resource==null)
            throw new IllegalStateException("Pre-entry evidence requires transaction");
        return resource;
    }
    public boolean lockAuthority(SmartParkPrincipal actor,UUID lot,UUID gate,Instant now){
        if(actor.authSessionId()==null)return false;
        if(jdbc.queryForList("""
                SELECT r.id FROM users u JOIN auth_sessions a ON a.user_id=u.id JOIN user_roles r ON r.user_id=u.id
                WHERE u.id=? AND u.status='ACTIVE' AND a.id=? AND a.portal='PARTNER'
                  AND a.rotated_at IS NULL AND a.revoked_at IS NULL AND a.expires_at>?
                  AND r.lot_id=? AND r.status='ACTIVE' AND r.role IN ('OWNER','MANAGER','GUARD')
                FOR SHARE OF u,a,r NOWAIT
                """,UUID.class,actor.userId(),actor.authSessionId(),stamp(now),lot).isEmpty())return false;
        if(jdbc.queryForList("SELECT id FROM lots WHERE id=? AND status='ACTIVE' FOR SHARE NOWAIT",UUID.class,lot).size()!=1)return false;
        if(jdbc.queryForList("""
                SELECT id FROM gates WHERE id=? AND lot_id=? AND status='ACTIVE' AND direction IN ('ENTRY','BOTH') FOR SHARE NOWAIT
                """,UUID.class,gate,lot).size()!=1)return false;
        return jdbc.queryForList("""
                SELECT capability FROM lot_capabilities WHERE lot_id=? AND enabled AND capability IN ('MANUAL_ENTRY','PHOTO_CAPTURE')
                FOR SHARE NOWAIT
                """,String.class,lot).size()==2;
    }
    public Optional<Row> byIntent(UUID lot,UUID request,boolean lock){
        return jdbc.query("SELECT * FROM walk_in_entry_evidence_claims WHERE lot_id=? AND request_id=?"+(lock?" FOR UPDATE NOWAIT":""),
                MAPPER,lot,request).stream().findFirst();
    }
    public Optional<Row> byId(UUID image,boolean lock){
        return jdbc.query("SELECT * FROM walk_in_entry_evidence_claims WHERE image_id=?"+(lock?" FOR UPDATE NOWAIT":""),
                MAPPER,image).stream().findFirst();
    }
    public void reserve(UUID image,UUID lot,UUID gate,SmartParkPrincipal actor,UUID request,String plate,String type,
                        int bytes,String sha,Instant captured,Instant expires){
        jdbc.update("""
                INSERT INTO walk_in_entry_evidence_claims(image_id,lot_id,gate_id,actor_id,auth_session_id,request_id,
                     plate_normalized,vehicle_type,byte_count,content_sha256,captured_at,expires_at,state)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'RESERVED')
                """,image,lot,gate,actor.userId(),actor.authSessionId(),request,plate,type,bytes,sha,stamp(captured),stamp(expires));
    }
    public int lease(UUID image,UUID lease,Instant now,Instant until){
        return jdbc.update("""
                UPDATE walk_in_entry_evidence_claims SET lease_id=?,lease_until=?
                WHERE image_id=? AND state='RESERVED' AND expires_at>? AND (lease_until IS NULL OR lease_until<=?)
                """,lease,stamp(until),image,stamp(now),stamp(now));
    }
    public int ready(UUID image,UUID lease,Instant now){
        return jdbc.update("""
                UPDATE walk_in_entry_evidence_claims SET state='READY',verified_at=?,lease_id=NULL,lease_until=NULL
                WHERE image_id=? AND state='RESERVED' AND lease_id=? AND lease_until>? AND expires_at>?
                """,stamp(now),image,lease,stamp(now),stamp(now));
    }
    public int attach(Row row,UUID session,Instant now){
        // A single existing confirmed session is checked with the actual operator-supplied plate/class.
        var retention=jdbc.queryForList("""
                SELECT l.image_retention_days FROM parking_sessions p JOIN lots l ON l.id=p.lot_id
                WHERE p.id=? AND p.lot_id=? AND p.entry_gate_id=? AND p.plate_normalized=? AND p.vehicle_type=?
                    AND p.walk_in_pricing AND p.reservation_id IS NULL AND p.status='ACTIVE'
                    AND p.pricing_status='PENDING_CALCULATION'
                """,Integer.class,session,row.lot(),row.gate(),row.plate(),row.type());
        if(retention.size()!=1)return 0;
        if(jdbc.update("""
                UPDATE walk_in_entry_evidence_claims SET state='ATTACHED',attached_session_id=?
                WHERE image_id=? AND state='READY' AND expires_at>? AND lease_id IS NULL
                """,session,row.image(),stamp(now))!=1)return 0;
        jdbc.update("""
                INSERT INTO images(id,lot_id,session_id,captured_by,source,storage_key,captured_at,delete_after)
                VALUES(?,?,?,?,'GATE_ENTRY',?,?,?)
                """,row.image(),row.lot(),session,row.actor(),row.key(),stamp(row.captured()),
                stamp(row.captured().plusSeconds(Math.min(90,retention.getFirst())*86400L)));
        jdbc.update("""
                INSERT INTO gate_evidence(image_id,lot_id,session_id,gate_id,direction,request_id,byte_count,content_sha256,state)
                VALUES(?,?,?,?,'ENTRY',?,?,?,'READY')
                """,row.image(),row.lot(),session,row.gate(),row.request(),row.bytes(),row.sha());
        return 1;
    }
    public boolean attached(UUID image,UUID lot,UUID session){
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM walk_in_entry_evidence_claims WHERE image_id=? AND lot_id=?
                    AND attached_session_id=? AND state='ATTACHED')
                """,Boolean.class,image,lot,session));
    }
    public Optional<Row> claimCleanup(Instant now,UUID lease,Instant until){
        var rows=jdbc.query("""
                SELECT * FROM walk_in_entry_evidence_claims WHERE state IN ('RESERVED','READY','DELETING')
                  AND (state='DELETING' OR expires_at<=?) AND (lease_until IS NULL OR lease_until<=?)
                ORDER BY expires_at LIMIT 1 FOR UPDATE SKIP LOCKED
                """,MAPPER,stamp(now),stamp(now.minusSeconds(60)));
        if(rows.isEmpty())return Optional.empty();
        Row row=rows.getFirst();
        jdbc.update("UPDATE walk_in_entry_evidence_claims SET state='DELETING',lease_id=?,lease_until=? WHERE image_id=?",
                lease,stamp(until),row.image());
        return Optional.of(row);
    }
    public int deleted(UUID image,UUID lease){
        // No plate or image fingerprint retained for abandoned captures.
        return jdbc.update("""
                UPDATE walk_in_entry_evidence_claims SET state='DELETED',lease_id=NULL,lease_until=NULL,
                    plate_normalized=NULL,vehicle_type=NULL,content_sha256=NULL
                WHERE image_id=? AND lease_id=? AND state='DELETING'
                """,image,lease);
    }
}
