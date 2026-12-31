package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/**
 * Internal read-only provisional cash assessment for a pending ordinary walk-in.
 * No public API, receipt, claim, payable quote or payment/exit authority. The
 * existing booked policy's documented lot-wide assertion is only an assumption
 * here, not approval of final walk-in charging. A subsequent settlement boundary
 * must revalidate identity, benefits, policy, exact price and payment/exit rights.
 */
public final class WalkInCheckoutPreviewService {
    public enum Basis { BASE_ONLY, PLAIN_TARIFF_ESTIMATE }
    public enum HoldReason { IDENTITY_UNVERIFIED, POLICY_UNKNOWN, POLICY_ACTOR_UNVERIFIED,
        SESSION_COMPONENTS_PRESENT, PRIOR_PAYMENT_OR_INTENT, MODELED_BENEFIT_PRESENT, LOYALTY_POLICY_UNVERIFIED,
        CASH_CHANNEL_UNAVAILABLE, CASH_CONFIG_UNAVAILABLE, UNSAFE_CASH_AMOUNT }
    public enum BaseZeroKind { NOT_ZERO, CONFIGURED_ZERO, ACCRUED_ZERO }
    public enum PolicyAssumption { BOOKED_POLICY_LOT_WIDE_ASSUMPTION }

    public record CashEstimate(long parkingAmountVnd,long cashRoundingVnd,long estimatedCashAmountVnd,
                               int cashRoundingStep,long lotConfigVersion,long cashCapabilityVersion,
                               long policyVersion,Instant policyAffirmedAt,PolicyAssumption policyAssumption) {}
    public record Assessment(WalkInPricingService.BasePreview base,Instant expiresAt,Basis basis,
                             BaseZeroKind baseZeroKind,HoldReason holdReason,
                             BookedPayableQuoteEligibilityService.Reason modeledBenefitReason,
                             CashEstimate cashEstimate) {
        public boolean paymentAuthorized(){return false;}
        public boolean exitAuthorized(){return false;}
    }
    private record Context(UUID user,UUID vehicle,String plate,String lotStatus,String policy,long policyVersion,
                           UUID policyActor,Instant policyAt,int cashStep,long configVersion,
                           boolean components,boolean priorPayment) {}
    private final JdbcTemplate jdbc;
    private final WalkInPricingService basePricing;
    private final Clock clock;
    private final TransactionTemplate read;

    public WalkInCheckoutPreviewService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            WalkInPricingService basePricing,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.basePricing=Objects.requireNonNull(basePricing);this.clock=Objects.requireNonNull(clock);
        read=new TransactionTemplate(Objects.requireNonNull(manager));read.setReadOnly(true);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public Assessment previewForPartner(UUID lotId,UUID sessionId){
        if(lotId==null||sessionId==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return read.execute(status->assess(lotId,sessionId));
    }

    private Assessment assess(UUID lotId,UUID sessionId){
        // Reuses exact identity/scope, immutable pin and historical tariff checks
        // inside this very read snapshot, not an independent nested transaction.
        var base=basePricing.previewInReadSnapshot(lotId,sessionId);
        Instant at=base.quoteAt(),expires=at.plusSeconds(300);
        BaseZeroKind zero=base.baseAmountVnd()!=0?BaseZeroKind.NOT_ZERO:
                base.blockPriceVnd()==0?BaseZeroKind.CONFIGURED_ZERO:BaseZeroKind.ACCRUED_ZERO;
        var rows=jdbc.query("""
                SELECT s.user_id,s.vehicle_id,s.plate_normalized,l.status AS lot_status,
                       l.booked_pricing_policy,l.booked_pricing_policy_version,l.booked_pricing_policy_actor,
                       l.booked_pricing_policy_at,l.cash_rounding_step,l.config_version,
                       (s.addon_fee<>0 OR s.discount_amount<>0 OR s.combo_id IS NOT NULL
                           OR s.guest_token_hash IS NOT NULL OR s.offline_token_hash IS NOT NULL) AS components,
                       (EXISTS(SELECT 1 FROM payments p WHERE p.session_id=s.id)
                           OR EXISTS(SELECT 1 FROM topup_orders o WHERE o.session_id=s.id)
                           OR EXISTS(SELECT 1 FROM wallet_transactions wt
                             WHERE wt.entry_key LIKE 'go-pay-'||s.id::text||'-%'
                                 OR wt.entry_key LIKE 'pay-session-'||s.id::text||'-%')) AS prior_payment
                FROM parking_sessions s JOIN lots l ON l.id=s.lot_id
                WHERE s.id=? AND s.lot_id=? AND s.walk_in_pricing AND s.reservation_id IS NULL
                """,(rs,n)->{
            Timestamp policyAt=rs.getTimestamp("booked_pricing_policy_at");
            return new Context(rs.getObject("user_id",UUID.class),rs.getObject("vehicle_id",UUID.class),
                    rs.getString("plate_normalized"),rs.getString("lot_status"),rs.getString("booked_pricing_policy"),
                    rs.getLong("booked_pricing_policy_version"),rs.getObject("booked_pricing_policy_actor",UUID.class),
                    policyAt==null?null:policyAt.toInstant(),rs.getInt("cash_rounding_step"),rs.getLong("config_version"),
                    rs.getBoolean("components"),rs.getBoolean("prior_payment"));
        },sessionId,lotId);
        if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
        Context c=rows.getFirst();
        if(c.components())return hold(base,expires,zero,HoldReason.SESSION_COMPONENTS_PRESENT,null);
        if(c.priorPayment())return hold(base,expires,zero,HoldReason.PRIOR_PAYMENT_OR_INTENT,null);
        // The V019 helper covers plate/global/lot and user-based rights. Missing
        // user/vehicle identity leaves user-specific entitlements unknowable.
        if(!knownIdentity(c,base,expires))return hold(base,expires,zero,HoldReason.IDENTITY_UNVERIFIED,null);
        if(!"PLAIN_TARIFF_ONLY".equals(c.policy())||c.policyVersion()<1||c.policyActor()==null||c.policyAt()==null||c.policyAt().isAfter(at))
            return hold(base,expires,zero,HoldReason.POLICY_UNKNOWN,null);
        if(!exists("""
                SELECT EXISTS(SELECT 1 FROM users u JOIN user_roles r ON r.user_id=u.id
                    WHERE u.id=? AND u.status='ACTIVE' AND r.lot_id=? AND r.status='ACTIVE' AND r.role IN ('OWNER','MANAGER'))
                """,c.policyActor(),lotId))return hold(base,expires,zero,HoldReason.POLICY_ACTOR_UNVERIFIED,null);
        var benefit=BookedPayableQuoteEligibilityService.modeledBenefitConflict(jdbc,sessionId,lotId,c.user(),c.vehicle(),c.plate(),
                base.vehicleType().name(),base.entryAt(),expires);
        if(benefit!=null)return hold(base,expires,zero,HoldReason.MODELED_BENEFIT_PRESENT,benefit);
        // Loyalty tier, current/lifetime points and ledger activity are modeled,
        // but no approved direct fee conversion or reconciliation rule exists
        // for this walk-in slice. Do not infer no benefit from zero balance alone.
        if(exists("""
                SELECT EXISTS(SELECT 1 FROM loyalty_accounts a WHERE a.user_id=?
                    AND (a.tier<>'MEMBER' OR a.points_balance<>0 OR a.lifetime_points<>0
                        OR EXISTS(SELECT 1 FROM loyalty_transactions t WHERE t.account_id=a.id AND t.points_delta<>0)))
                """,c.user()))return hold(base,expires,zero,HoldReason.LOYALTY_POLICY_UNVERIFIED,null);
        var cap=jdbc.queryForList("SELECT version FROM lot_capabilities WHERE lot_id=? AND capability='CASH_PAYMENT' AND enabled",Long.class,lotId);
        if(cap.size()!=1)return hold(base,expires,zero,HoldReason.CASH_CHANNEL_UNAVAILABLE,null);
        if(!"ACTIVE".equals(c.lotStatus())||c.cashStep()<1||c.configVersion()<0||cap.getFirst()<0)
            return hold(base,expires,zero,HoldReason.CASH_CONFIG_UNAVAILABLE,null);
        long amount=base.baseAmountVnd(),remainder=amount%c.cashStep();
        long rounding=remainder==0?0:c.cashStep()-remainder;
        if(rounding>MAX_SAFE_VND-amount)return hold(base,expires,zero,HoldReason.UNSAFE_CASH_AMOUNT,null);
        requireCurrent(base,expires);
        // This is the V019 cash round-up convention; no assertion that ordinary
        // walk-in final charging is approved, nor that the amount stays constant
        // until expiry. Actual elapsed amount must be rechecked at settlement.
        var estimate=new CashEstimate(amount,rounding,amount+rounding,c.cashStep(),c.configVersion(),cap.getFirst(),
                c.policyVersion(),c.policyAt(),PolicyAssumption.BOOKED_POLICY_LOT_WIDE_ASSUMPTION);
        return new Assessment(base,expires,Basis.PLAIN_TARIFF_ESTIMATE,zero,null,null,estimate);
    }

    private boolean knownIdentity(Context c,WalkInPricingService.BasePreview base,Instant expires){
        if(c.user()==null||c.vehicle()==null||c.plate()==null||c.plate().isBlank())return false;
        return exists("""
                SELECT EXISTS(SELECT 1 FROM vehicles v JOIN users u ON u.id=v.owner_user_id
                    WHERE v.id=? AND v.owner_user_id=? AND v.plate_normalized=? AND v.vehicle_type=?
                        AND v.deleted_at IS NULL AND v.is_verified AND u.status='ACTIVE'
                        AND EXISTS(SELECT 1 FROM user_roles r WHERE r.user_id=u.id AND r.role='DRIVER'
                            AND r.lot_id IS NULL AND r.status='ACTIVE')
                        AND NOT EXISTS(SELECT 1 FROM vehicle_shares sh WHERE sh.vehicle_id=v.id AND sh.created_at<?
                            AND (sh.expires_at IS NULL OR sh.expires_at>?) AND (sh.revoked_at IS NULL OR sh.revoked_at>?)))
                """,c.vehicle(),c.user(),c.plate(),base.vehicleType().name(),Timestamp.from(expires),
                Timestamp.from(base.entryAt()),Timestamp.from(base.entryAt()));
    }
    private Assessment hold(WalkInPricingService.BasePreview base,Instant expires,BaseZeroKind zero,HoldReason reason,
                            BookedPayableQuoteEligibilityService.Reason benefit){
        requireCurrent(base,expires);
        return new Assessment(base,expires,Basis.BASE_ONLY,zero,reason,benefit,null);
    }
    private void requireCurrent(WalkInPricingService.BasePreview base,Instant expires){
        Instant now=now();if(now.isBefore(base.quoteAt())||!now.isBefore(expires))throw new ApiException(ErrorCode.VERSION_CONFLICT);
    }
    private boolean exists(String sql,Object...args){return Boolean.TRUE.equals(jdbc.queryForObject(sql,Boolean.class,args));}
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
}
