package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/** Internal recorded-state snapshot only, never shift, payment, exception or exit authority. */
public final class PartnerHandoverSnapshotService {
    private static final String PRESENT="s.status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')";
    private static final String ATTENTION="(s.status<>'ACTIVE' OR s.pricing_status='PENDING_CALCULATION' OR COALESCE(v.theft_locked,false))";
    public record Presence(long total,long active,long awaitingPayment,long paidWaitingExit,long exception,
                           long pendingPrice,long knownTheftLocked,long attentionTotal) {}
    public record Attention(UUID sessionId,String plate,Instant entryAt,String status,String pricingStatus,
                            Long recordedFeeVnd,boolean knownTheftLocked) {}
    public enum ShiftState { NO_OPEN_SHIFT, RECORDED_OPEN_SHIFT }
    public enum ReceiptCoverage { NONE_RECORDED, VERIFIED_RECORDS_ONLY, UNKNOWN_PROVENANCE }
    public record AssistedReceipts(long verifiedCount,Long verifiedAmountVnd,ReceiptCoverage coverage) {}
    // Legacy auto-open does not verify cash; physical reconciliation is unknown.
    public record OwnShift(ShiftState state,UUID shiftId,Instant openedAt,Long openingCashVnd,Long countedCashVnd,
                           Long expectedCashVnd,Long differenceVnd,AssistedReceipts assistedTopups,
                           Long recordedParkingCashPaymentCount,Long verifiedParkingCashVnd) {}
    public record RecordedExceptions(long openSessionExceptions,long openDeviceIncidents,boolean completeQueue) {}
    public record Snapshot(UUID lotId,Instant asOf,boolean shiftManagementEnabled,boolean photoCaptureEnabled,
                           Presence presence,List<Attention> attention,boolean attentionTruncated,
                           OwnShift ownShift,Long lotRecordedOpenShiftCount,
                           GateEvidenceRepository.EntryCoverage entryEvidence,long recordedManualMissingEntry,
                           RecordedExceptions exceptions) {}
    private record ShiftRow(UUID id,Instant openedAt) {}
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final GateEvidenceRepository evidence;
    private final Clock clock;
    private final TransactionTemplate read;

    public PartnerHandoverSnapshotService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,GateEvidenceRepository evidence,Clock clock) {
        this.jdbc=jdbc;this.auth=auth;this.evidence=evidence;this.clock=clock;
        read=new TransactionTemplate(manager);
        read.setReadOnly(true);
        read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
    }
    public Snapshot snapshot(UUID lot) {
        if(lot==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return read.execute(tx->{
            Instant now=clock.instant().truncatedTo(ChronoUnit.MICROS);
            var roles=jdbc.queryForList("""
                    SELECT r.role FROM users u JOIN user_roles r ON r.user_id=u.id
                    WHERE u.id=? AND u.status='ACTIVE' AND r.lot_id=? AND r.status='ACTIVE'
                    AND r.role IN ('OWNER','MANAGER','GUARD')
                    """,String.class,actor.userId(),lot).stream().map(RoleName::valueOf)
                    .filter(role->actor.hasLotRole(lot,role)).toList();
            if(roles.isEmpty())throw new ApiException(ErrorCode.FORBIDDEN);
            boolean manager=roles.contains(RoleName.OWNER)||roles.contains(RoleName.MANAGER);
            Presence present=jdbc.queryForObject("""
                    SELECT count(*) AS total,count(*) FILTER(WHERE s.status='ACTIVE') AS active,
                      count(*) FILTER(WHERE s.status='AWAITING_PAYMENT') AS awaiting,
                      count(*) FILTER(WHERE s.status='PAID') AS paid,
                      count(*) FILTER(WHERE s.status='EXCEPTION') AS exception,
                      count(*) FILTER(WHERE s.pricing_status='PENDING_CALCULATION') AS pending,
                      count(*) FILTER(WHERE COALESCE(v.theft_locked,false)) AS theft,
                      count(*) FILTER(WHERE
                    """+ATTENTION+"""
                    ) AS attention FROM parking_sessions s LEFT JOIN vehicles v ON v.id=s.vehicle_id
                    WHERE s.lot_id=? AND
                    """+PRESENT,(rs,n)->new Presence(rs.getLong("total"),rs.getLong("active"),
                    rs.getLong("awaiting"),rs.getLong("paid"),rs.getLong("exception"),rs.getLong("pending"),
                    rs.getLong("theft"),rs.getLong("attention")),lot);
            var attention=jdbc.query("""
                    SELECT s.id,s.plate_normalized,s.entry_at,s.status,s.pricing_status,
                      CASE WHEN s.pricing_status='PENDING_CALCULATION' OR s.total_fee<0 OR s.total_fee>? THEN NULL ELSE s.total_fee END AS fee,
                      COALESCE(v.theft_locked,false) AS theft
                    FROM parking_sessions s LEFT JOIN vehicles v ON v.id=s.vehicle_id WHERE s.lot_id=? AND
                    """+PRESENT+" AND "+ATTENTION+" ORDER BY s.entry_at,s.id LIMIT 20",
                    (rs,n)->new Attention(rs.getObject("id",UUID.class),rs.getString("plate_normalized"),
                    rs.getTimestamp("entry_at").toInstant(),rs.getString("status"),rs.getString("pricing_status"),
                    rs.getObject("fee",Long.class),rs.getBoolean("theft")),MAX_SAFE_VND,lot);
            long manual=count("""
                    SELECT count(*) FROM parking_sessions s WHERE s.lot_id=? AND
                    """+PRESENT+"""
                     AND s.reservation_id IS NOT NULL
                     AND EXISTS(SELECT 1 FROM audit_logs a WHERE a.lot_id=s.lot_id AND a.entity_id=s.id
                      AND a.action='BOOKED_ENTRY_CONFIRMED' AND a.entity_type='PARKING_SESSION'
                      AND a.after_data->>'reservationId'=s.reservation_id::text
                      AND a.after_data->>'gateId'=s.entry_gate_id::text
                      AND a.after_data->'physicalConfirmed'='true'::jsonb
                      AND a.after_data->>'evidenceState'='MISSING_MANUAL')
                    """,lot);
            long exceptions=count("""
                    SELECT count(*) FROM session_exceptions e WHERE e.lot_id=? AND e.status='OPEN'
                    AND (e.session_id IS NULL OR EXISTS(SELECT 1 FROM parking_sessions s WHERE s.id=e.session_id AND s.lot_id=e.lot_id))
                    """,lot);
            long devices=count("""
                    SELECT count(*) FROM operation_incidents i JOIN devices d ON d.id=i.device_id
                    WHERE i.lot_id=? AND d.lot_id=i.lot_id AND i.status='OPEN'
                    """,lot);
            return new Snapshot(lot,now,capability(lot,"SHIFT_MANAGEMENT"),capability(lot,"PHOTO_CAPTURE"),
                    present,List.copyOf(attention),present.attentionTotal()>attention.size(),
                    ownShift(lot,actor.userId(),now),manager?count("SELECT count(*) FROM shifts WHERE lot_id=? AND status='OPEN'",lot):null,
                    evidence.entryCoverage(lot,now),manual,new RecordedExceptions(exceptions,devices,false));
        });
    }
    private long count(String sql,Object...args){return jdbc.queryForObject(sql,Long.class,args);}
    private boolean capability(UUID lot,String name){
        return count("SELECT count(*) FROM lot_capabilities WHERE lot_id=? AND capability=? AND enabled",lot,name)==1;
    }
    private OwnShift ownShift(UUID lot,UUID actor,Instant now){
        var rows=jdbc.query("SELECT id,opened_at FROM shifts WHERE lot_id=? AND guard_id=? AND status='OPEN'",
                (rs,n)->new ShiftRow(rs.getObject("id",UUID.class),rs.getTimestamp("opened_at").toInstant()),lot,actor);
        if(rows.isEmpty())return new OwnShift(ShiftState.NO_OPEN_SHIFT,null,null,null,null,null,null,null,null,null);
        if(rows.size()!=1)throw new ApiException(ErrorCode.VERSION_CONFLICT);
        var row=rows.getFirst();UUID shift=row.id();Instant opened=row.openedAt();
        var assisted=assistedReceipts(lot,actor,shift,opened,now);
        // Scoped recorded rows only, no assertion of a parking cash receipt.
        long parking=count("""
                SELECT count(*) FROM payments p JOIN parking_sessions s ON s.id=p.session_id AND s.lot_id=p.lot_id
                WHERE p.lot_id=? AND p.shift_id=? AND p.provider='CASH' AND p.auth_method='CASH'
                AND p.purpose='PARKING_FEE' AND p.status='PAID' AND p.paid_at BETWEEN ? AND ?
                """,lot,shift,Timestamp.from(opened),Timestamp.from(now));
        return new OwnShift(ShiftState.RECORDED_OPEN_SHIFT,shift,opened,null,null,null,null,assisted,parking,null);
    }
    private AssistedReceipts assistedReceipts(UUID lot,UUID actor,UUID shift,Instant opened,Instant now){
        // Strict known writer shape; extra/orphan ledger, refund or inconsistent order holds amount.
        return jdbc.queryForObject("""
                WITH lot_keys AS (
                  SELECT p.id, CASE
                    WHEN p.idempotency_key ~ '^ASSISTED2:[0-9a-f]{64}$' THEN p.idempotency_key
                    WHEN LEFT(p.idempotency_key,18)='ASSISTED:'||LEFT(p.lot_id::text,8)||':'
                      AND char_length(substring(p.idempotency_key FROM 19)) BETWEEN 1 AND 75
                      AND substring(p.idempotency_key FROM 19) ~ '[^[:space:]]'
                      AND ascii(LEFT(substring(p.idempotency_key FROM 19),1))>32
                      AND ascii(RIGHT(substring(p.idempotency_key FROM 19),1))>32
                    THEN 'ASSISTED2:'||encode(digest(convert_to(p.lot_id::text||':'||substring(p.idempotency_key FROM 19),'UTF8'),'sha256'),'hex')
                    END AS canonical_key
                  FROM payments p WHERE p.lot_id=?
                    AND (p.idempotency_key LIKE 'ASSISTED2:%' OR p.idempotency_key LIKE 'ASSISTED:%')
                ), scoped_keys AS (
                  SELECT id,canonical_key,count(*) OVER(PARTITION BY canonical_key) AS occurrences FROM lot_keys
                ), candidates AS (
                  SELECT p.amount, COALESCE(
                    k.canonical_key IS NOT NULL AND k.occurrences=1
                    AND p.provider='CASH' AND p.auth_method='CASH' AND p.status='PAID'
                    AND p.session_id IS NULL AND p.resident_billing_item_id IS NULL
                    AND p.cash_rounding_amount=0 AND p.amount BETWEEN 10000 AND 5000000 AND p.amount<=?
                    AND p.paid_at BETWEEN ? AND ?
                    AND o.id IS NOT NULL AND o.status='SUCCESS' AND o.provider='CASH' AND o.service_type='ASSISTED_TOPUP'
                    AND o.target_user_id=p.user_id AND o.payer_user_id=? AND o.amount=p.amount AND o.paid_at=p.paid_at
                    AND o.expires_at>o.paid_at
                    AND p.provider_txn_id IS NULL AND o.provider_txn_id IS NULL
                    AND o.session_id IS NULL AND o.package_id IS NULL AND o.service_ref_id IS NULL
                    AND o.bonus_amount=0 AND o.loyalty_points=0
                    AND (SELECT count(*) FROM payments x WHERE x.topup_order_id=o.id)=1
                    AND NOT EXISTS(SELECT 1 FROM refunds f WHERE f.payment_id=p.id)
                    AND (SELECT count(*) FROM wallet_transactions t WHERE t.payment_id=p.id OR t.topup_order_id=o.id
                        OR t.entry_key='LEDGER:'||p.idempotency_key)=1
                    AND EXISTS(SELECT 1 FROM wallet_transactions t JOIN wallets w ON w.id=t.wallet_id
                        WHERE t.payment_id=p.id AND t.topup_order_id=o.id AND w.user_id=p.user_id
                        AND t.entry_key='LEDGER:'||p.idempotency_key AND t.type='TOPUP' AND t.balance_type='MAIN'
                        AND t.delta=p.amount AND t.balance_after>=t.delta AND t.refund_id IS NULL),false) AS verified
                  FROM payments p LEFT JOIN topup_orders o ON o.id=p.topup_order_id
                  LEFT JOIN scoped_keys k ON k.id=p.id
                  WHERE p.lot_id=? AND p.shift_id=? AND p.purpose='ASSISTED_TOPUP'
                )
                SELECT count(*) AS candidates,count(*) FILTER(WHERE verified) AS verified,
                      sum(amount) FILTER(WHERE verified) AS amount FROM candidates
                """,(rs,n)->{
            long candidates=rs.getLong("candidates"),verified=rs.getLong("verified");
            var amount=rs.getBigDecimal("amount");
            if(candidates==0)return new AssistedReceipts(0,null,ReceiptCoverage.NONE_RECORDED);
            if(candidates!=verified||amount==null||amount.compareTo(java.math.BigDecimal.valueOf(MAX_SAFE_VND))>0)
                return new AssistedReceipts(verified,null,ReceiptCoverage.UNKNOWN_PROVENANCE);
            return new AssistedReceipts(verified,amount.longValueExact(),ReceiptCoverage.VERIFIED_RECORDS_ONLY);
        },lot,MAX_SAFE_VND,Timestamp.from(opened),Timestamp.from(now),actor,lot,shift);
    }
}
