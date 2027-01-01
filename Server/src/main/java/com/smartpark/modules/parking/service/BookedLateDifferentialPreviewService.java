package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

/** Internal, unregistered snapshot preview of a late base-price difference for
 * one confirmed WALLET_PIN initial booked payment. No payable quote, claim, fee
 * freeze, exit permission, payment or gate operation. No-charge, supplementary
 * receipts, refunds and unmodeled benefits remain unsupported. This read
 * snapshot is not the concurrency protocol for any later settlement.
 */
public final class BookedLateDifferentialPreviewService {
    public record Preview(UUID receiptId,UUID sessionId,UUID lotId,UUID tariffId,int tariffVersion,
                          Instant entryAt,Instant paidAt,Instant paidThroughAt,Instant asOf,Instant graceUntil,
                          boolean withinGrace,long confirmedPaidBaseVnd,long recomputedBaseVnd,long additionalBaseVnd){
        public boolean paymentAuthorized(){return false;}
        public boolean exitAuthorized(){return false;}
    }
    private record Basis(UUID receipt,UUID session,UUID lot,UUID user,UUID vehicle,String plate,VehicleType type,
                         UUID quote,UUID claimKey,String requestHash,UUID tariff,int version,Instant entry,Instant paidThrough,
                         Instant paid,Instant graceUntil,int graceMinutes,int blockMinutes,long blockPrice,long amount){}
    private final JdbcTemplate jdbc;
    private final TransactionTemplate read;
    private final TenantAuthorizationService auth;
    private final ParkingTariffCatalog catalog;
    private final ParkingTariffQuoteService quotes;
    private final Clock clock;

    public BookedLateDifferentialPreviewService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
            ParkingTariffCatalog catalog,ParkingTariffQuoteService quotes,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);this.catalog=Objects.requireNonNull(catalog);
        this.quotes=Objects.requireNonNull(quotes);this.clock=Objects.requireNonNull(clock);
        this.read=new TransactionTemplate(Objects.requireNonNull(manager));read.setReadOnly(true);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }
    public Preview previewForGo(UUID sessionId){
        var actor=auth.requireGoUser();if(!actor.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        if(sessionId==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return read.execute(status->calculate(sessionId,actor.userId(),clock.instant().truncatedTo(ChronoUnit.MICROS)));
    }
    private Preview calculate(UUID session,UUID user,Instant asOf){
        if(jdbc.queryForList("SELECT id FROM users WHERE id=? AND status='ACTIVE'",UUID.class,user).size()!=1||
                jdbc.queryForList("SELECT id FROM user_roles WHERE user_id=? AND role='DRIVER' AND status='ACTIVE' AND lot_id IS NULL",UUID.class,user).size()!=1)
            throw new ApiException(ErrorCode.FORBIDDEN);
        if(jdbc.queryForList("SELECT id FROM parking_sessions WHERE id=? AND user_id=?",UUID.class,session,user).size()!=1)
            throw new ApiException(ErrorCode.NOT_FOUND);
        Basis b=loadSinglePaidBasis(session,user);
        String expectedHash=TokenHasher.sha256Hex("BOOKED_INITIAL_V1|"+user+"|"+session+"|"+b.quote()+"|"+b.claimKey()+"|WALLET_PIN");
        if(!expectedHash.equals(b.requestHash())||asOf.isBefore(b.paid()))throw conflict("Invalid confirmed payment basis or preview time");
        try{
            // Same historical admission pin, never the newly active tariff.
            var snapshot=catalog.findForLot(b.lot(),b.tariff());var version=snapshot.version();
            if(version.version()!=b.version()||version.vehicleType()!=b.type()||
                    !("PUBLISHED".equals(snapshot.status())||"ARCHIVED".equals(snapshot.status()))||version.effectiveFrom()==null||
                    version.effectiveFrom().isAfter(b.entry())||(version.effectiveTo()!=null&&!version.effectiveTo().isAfter(b.entry())))
                throw conflict("Historical tariff pin changed");
            var rule=quotes.supportedRule(version,snapshot.rules());
            if(rule.blockMinutes()!=b.blockMinutes()||rule.priceVnd()!=b.blockPrice()||
                    quotes.preview(version,snapshot.rules(),b.entry(),b.paidThrough()).amountVnd()!=b.amount())
                throw conflict("Original paid tariff snapshot changed");
            // Preview is at the server's current microsecond, not a quote TTL.
            // Include rights that become effective exactly at that instant.
            var conflict=BookedPayableQuoteEligibilityService.modeledBenefitConflict(jdbc,b.session(),b.lot(),b.user(),b.vehicle(),b.plate(),
                    b.type().name(),b.entry(),asOf.plus(1,ChronoUnit.MICROS));
            if(conflict!=null)throw conflict("Late price uncertain: "+conflict.name());
            long recomputed=quotes.preview(version,snapshot.rules(),b.entry(),asOf).amountVnd();
            if(recomputed<b.amount())throw conflict("Confirmed base amount exceeds pinned recomputation");
            var difference=BookedExitGrace.difference(b.paid(),b.graceMinutes(),asOf,b.amount(),recomputed);
            if(!difference.graceUntil().equals(b.graceUntil()))throw conflict("Confirmed grace snapshot changed");
            return new Preview(b.receipt(),b.session(),b.lot(),b.tariff(),b.version(),b.entry(),b.paid(),b.paidThrough(),asOf,b.graceUntil(),
                    difference.withinGrace(),b.amount(),recomputed,difference.additionalBaseVnd());
        }catch(ParkingTariffCatalog.TariffUnavailable|ParkingTariffQuoteService.QuoteUnavailable|ArithmeticException|IllegalArgumentException ex){
            throw conflict("Pinned late price unavailable or unsafe");
        }
    }
    private Basis loadSinglePaidBasis(UUID session,UUID user){
        // One exact confirmed initial wallet settlement, not any PAID marker.
        // Fail closed on duplicates, unrelated legacy debits, refunds/disputes,
        // stale policy/capability, and any inconsistent persisted provenance.
        var rows=jdbc.query("""
                SELECT r.id AS receipt_id,r.session_id,r.lot_id,r.actor_id,s.vehicle_id,s.plate_normalized,s.vehicle_type,
                       r.quote_id,r.claim_key,r.request_hash,r.tariff_id,r.tariff_version,q.entry_at,r.paid_through_at,r.settled_at,
                       r.grace_until,r.grace_minutes,q.block_minutes,q.block_price_vnd,r.amount_vnd
                FROM booked_initial_settlements r JOIN booked_base_quotes q ON q.id=r.quote_id
                JOIN parking_sessions s ON s.id=r.session_id JOIN payments p ON p.id=r.payment_id
                JOIN lots l ON l.id=r.lot_id JOIN reservations b ON b.id=s.reservation_id
                WHERE r.session_id=? AND r.actor_id=? AND r.settlement_kind='WALLET_PIN' AND r.amount_vnd>0
                  AND q.session_id=r.session_id AND q.lot_id=r.lot_id AND q.actor_id=r.actor_id AND q.actor_portal='GO'
                  AND q.claim_key=r.claim_key AND q.claimed_at IS NOT NULL AND q.claimed_at<=r.settled_at AND q.superseded_at IS NULL
                  AND q.issued_at=r.paid_through_at AND r.settled_at<q.expires_at AND q.base_amount_vnd=r.amount_vnd
                  AND q.tariff_id=r.tariff_id AND q.tariff_version=r.tariff_version AND q.grace_minutes=r.grace_minutes
                  AND q.pricing_policy_version=r.policy_version AND q.lot_config_version=l.config_version AND q.cash_rounding_step=l.cash_rounding_step
                  AND l.booked_pricing_policy='PLAIN_TARIFF_ONLY' AND l.booked_pricing_policy_version=r.policy_version
                  AND l.booked_pricing_policy_actor IS NOT NULL AND l.booked_pricing_policy_at<=q.issued_at
                  AND EXISTS(SELECT 1 FROM lot_capabilities lc WHERE lc.lot_id=r.lot_id AND lc.capability='WALLET_PAYMENT' AND lc.enabled)
                  AND s.user_id=r.actor_id AND s.lot_id=r.lot_id AND s.tariff_id=r.tariff_id AND s.pricing_tariff_version=r.tariff_version
                  AND s.vehicle_type=q.vehicle_type AND s.entry_at=q.entry_at AND s.status='PAID' AND s.pricing_status='FINALIZED'
                  AND s.paid_at=r.settled_at AND s.pricing_finalized_at=r.settled_at AND s.exit_at IS NULL
                  AND s.base_fee=r.amount_vnd AND s.total_fee=r.amount_vnd AND s.addon_fee=0 AND s.discount_amount=0
                  AND s.combo_id IS NULL AND s.guest_token_hash IS NULL AND s.offline_token_hash IS NULL
                  AND b.user_id=s.user_id AND b.lot_id=s.lot_id AND b.vehicle_type=s.vehicle_type AND b.status='CHECKED_IN'
                  AND (SELECT count(*) FROM capacity_holds h WHERE h.reservation_id=b.id AND h.lot_id=s.lot_id AND h.vehicle_type=s.vehicle_type
                    AND h.status='CONSUMED' AND h.consumed_at IS NOT NULL)=1
                  AND (SELECT count(*) FROM entry_qr_tokens e WHERE e.used_session_id=s.id AND e.reservation_id=b.id AND e.lot_id=s.lot_id
                    AND e.user_id=s.user_id AND e.vehicle_type=s.vehicle_type AND e.used_at IS NOT NULL AND e.revoked_at IS NULL)=1
                  AND p.user_id=r.actor_id AND p.lot_id=r.lot_id AND p.session_id=r.session_id AND p.amount=r.amount_vnd AND p.cash_rounding_amount=0
                  AND p.provider='WALLET' AND p.auth_method='PIN' AND p.purpose='PARKING_FEE' AND p.status='PAID' AND p.paid_at=r.settled_at
                  AND p.idempotency_key='booked-initial:'||r.id::text AND p.shift_id IS NULL AND p.topup_order_id IS NULL AND p.resident_billing_item_id IS NULL
                  AND p.provider_txn_id IS NULL AND (SELECT count(*) FROM payments WHERE session_id=s.id)=1
                  AND NOT EXISTS(SELECT 1 FROM refunds f WHERE f.payment_id=p.id)
                  AND (SELECT count(*) FROM wallet_transactions wt WHERE wt.payment_id=p.id) BETWEEN 1 AND 2
                  AND (SELECT count(DISTINCT wt.balance_type) FROM wallet_transactions wt WHERE wt.payment_id=p.id)=
                      (SELECT count(*) FROM wallet_transactions wt WHERE wt.payment_id=p.id)
                  AND (SELECT coalesce(sum(wt.delta),0) FROM wallet_transactions wt WHERE wt.payment_id=p.id)=-r.amount_vnd
                  AND NOT EXISTS(SELECT 1 FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE wt.payment_id=p.id
                    AND (w.user_id<>r.actor_id OR wt.type<>'PARKING_FEE' OR wt.delta>=0 OR wt.balance_type NOT IN ('MAIN','BONUS')
                         OR wt.entry_key<>'booked:'||r.id::text||':'||wt.balance_type OR wt.topup_order_id IS NOT NULL OR wt.refund_id IS NOT NULL))
                  AND NOT EXISTS(SELECT 1 FROM wallet_transactions wt WHERE wt.entry_key LIKE ('booked:'||r.id::text||':%')
                    AND wt.payment_id IS DISTINCT FROM p.id)
                  AND NOT EXISTS(SELECT 1 FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE w.user_id=s.user_id
                    AND (wt.entry_key LIKE 'go-pay-'||s.id::text||'-%' OR wt.entry_key LIKE 'pay-session-'||s.id::text||'-%'))
                """,BookedLateDifferentialPreviewService::basis,session,user);
        if(rows.size()!=1)throw conflict("No exact confirmed initial wallet receipt; late preview unavailable");
        return rows.getFirst();
    }
    private static Basis basis(ResultSet rs,int n)throws SQLException{
        return new Basis(id(rs,"receipt_id"),id(rs,"session_id"),id(rs,"lot_id"),id(rs,"actor_id"),id(rs,"vehicle_id"),
                rs.getString("plate_normalized"),VehicleType.valueOf(rs.getString("vehicle_type")),id(rs,"quote_id"),id(rs,"claim_key"),rs.getString("request_hash"),
                id(rs,"tariff_id"),rs.getInt("tariff_version"),at(rs,"entry_at"),at(rs,"paid_through_at"),at(rs,"settled_at"),at(rs,"grace_until"),
                rs.getInt("grace_minutes"),rs.getInt("block_minutes"),rs.getLong("block_price_vnd"),rs.getLong("amount_vnd"));
    }
    private static UUID id(ResultSet rs,String field)throws SQLException{return rs.getObject(field,UUID.class);}
    private static Instant at(ResultSet rs,String field)throws SQLException{return rs.getTimestamp(field).toInstant();}
    private static ApiException conflict(String reason){return new ApiException(ErrorCode.VERSION_CONFLICT,reason);}
}