package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/** Internal price eligibility only. Explicit lot affirmation plus absence of
 * actual modeled benefits is necessary, not sufficient for authorization.
 * All reads share one repeatable-read snapshot. A future settlement must
 * revalidate under the same atomic write transaction (including concurrent
 * benefits/config changes), enforce payment authorization/limits, and write
 * payment, ledger, outbox and session state together. No endpoint or bean.
 */
public final class BookedPayableQuoteEligibilityService {
    public enum Channel { WALLET, CASH }
    public enum Reason { ELIGIBLE_SIMPLE_PRICE, POLICY_UNKNOWN, POLICY_OR_CONFIG_CHANGED, CHANNEL_UNAVAILABLE, GRACE_CHANGED,
        SESSION_COMPONENTS_PRESENT, PRIOR_PAYMENT, MONTHLY_PASS, COMBO, ADDON, PROMOTION_OR_VOUCHER,
        RESIDENT_OR_VISITOR, CORPORATE, UNSAFE_CASH_AMOUNT }
    public record Price(UUID quoteId,UUID sessionId,UUID lotId,UUID tariffId,int tariffVersion,
                        Instant issuedAt,Instant expiresAt,long policyVersion,int graceMinutes,Channel channel,
                        long baseAmountVnd,long addonAmountVnd,long discountVnd,long parkingAmountVnd,
                        long cashRoundingVnd,long payableAmountVnd){}
    public record Assessment(Reason reason,Price price){public boolean paymentAuthorized(){return false;}}
    private record Scope(UUID actor,UUID lot,boolean go){String portal(){return go?"GO":"PARTNER";}}
    private record Context(UUID quote,UUID session,UUID lot,UUID user,UUID vehicle,String plate,String vehicleType,
                           UUID tariff,int tariffVersion,Instant entry,Instant issued,Instant expires,int block,long rate,long base,
                           int grace,int currentGrace,int cashStep,Long quotedPolicyVersion,Integer quotedCashStep,Long quotedConfigVersion,long configVersion,
                           String policy,long policyVersion,UUID policyActor,Instant policyAt,
                           boolean superseded,UUID claimKey,boolean sessionComponents){}
    private final JdbcTemplate jdbc;
    private final TransactionTemplate read;
    private final TenantAuthorizationService auth;
    private final BookedFeePreviewService previews;
    private final Clock clock;
    public BookedPayableQuoteEligibilityService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
                                                 BookedFeePreviewService previews,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);this.previews=Objects.requireNonNull(previews);this.clock=Objects.requireNonNull(clock);
        this.read=new TransactionTemplate(Objects.requireNonNull(manager));read.setReadOnly(true);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }
    public Assessment assessForGo(UUID session,UUID quote,Channel channel){
        var p=auth.requireGoUser();if(!p.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        return assess(new Scope(p.userId(),null,true),session,quote,channel);
    }
    public Assessment assessForPartner(UUID lot,UUID session,UUID quote,Channel channel){
        var p=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return assess(new Scope(p.userId(),lot,false),session,quote,channel);
    }
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private Assessment assess(Scope scope,UUID session,UUID quote,Channel channel){
        if(session==null||quote==null||channel==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return read.execute(status->assessInSnapshot(scope,session,quote,channel,null,false));
    }

    // Only the internal Go wallet claim orchestrator may use this path after
    // taking its session/wallet/lot/provenance and benefit locks.
    Assessment assessGoForLockedClaim(UUID session,UUID quote,UUID claimKey){
        BookedFeePreviewService.requireWriteTransaction(jdbc);
        var actor=auth.requireGoUser();if(!actor.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        if(session==null||quote==null||claimKey==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return assessInSnapshot(new Scope(actor.userId(),null,true),session,quote,Channel.WALLET,claimKey,true);
    }

    private Assessment assessInSnapshot(Scope scope,UUID session,UUID quote,Channel channel,UUID acceptedClaim,boolean lockedWrite){
            var rows=jdbc.query("""
                    SELECT q.*,ps.user_id,ps.vehicle_id,ps.plate_normalized,l.exit_grace_minutes,l.cash_rounding_step AS current_cash_step,l.config_version,
                           l.booked_pricing_policy,l.booked_pricing_policy_version,l.booked_pricing_policy_actor,l.booked_pricing_policy_at,
                           (ps.addon_fee<>0 OR ps.discount_amount<>0 OR ps.combo_id IS NOT NULL
                              OR ps.guest_token_hash IS NOT NULL OR ps.offline_token_hash IS NOT NULL) AS session_components
                    FROM booked_base_quotes q JOIN parking_sessions ps ON ps.id=q.session_id AND ps.lot_id=q.lot_id
                    JOIN lots l ON l.id=q.lot_id
                    WHERE q.id=? AND q.session_id=? AND q.actor_id=? AND q.actor_portal=? AND
                    """+(scope.go()?" ps.user_id=?":" ps.lot_id=?"),BookedPayableQuoteEligibilityService::context,
                    quote,session,scope.actor(),scope.portal(),scope.go()?scope.actor():scope.lot());
            if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
            Context c=rows.getFirst();requireCurrent(c,acceptedClaim);
            UUID priceScope=scope.go()?scope.actor():scope.lot();
            var p=lockedWrite?previews.previewInLockedWrite(session,priceScope,scope.go(),c.issued()):
                    previews.previewInReadSnapshot(session,priceScope,scope.go(),c.issued());
            if(!p.lotId().equals(c.lot())||!p.tariffId().equals(c.tariff())||p.tariffVersion()!=c.tariffVersion()||
                    !p.vehicleType().name().equals(c.vehicleType())||!p.entryAt().equals(c.entry())||p.baseAmountVnd()!=c.base()||
                    p.blockMinutes()!=c.block()||p.blockPriceVnd()!=c.rate())throw new ApiException(ErrorCode.VERSION_CONFLICT);
            if(!"PLAIN_TARIFF_ONLY".equals(c.policy())||c.policyVersion()<1||c.policyActor()==null||c.policyAt()==null||c.policyAt().isAfter(c.issued()))
                return blocked(Reason.POLICY_UNKNOWN);
            if(c.quotedPolicyVersion()==null||c.quotedCashStep()==null||c.quotedConfigVersion()==null||
                    c.quotedPolicyVersion()!=c.policyVersion()||c.quotedCashStep()!=c.cashStep()||c.quotedConfigVersion()!=c.configVersion())
                return blocked(Reason.POLICY_OR_CONFIG_CHANGED);
            if(c.grace()!=c.currentGrace())return blocked(Reason.GRACE_CHANGED);
            String cap=channel==Channel.WALLET?"WALLET_PAYMENT":"CASH_PAYMENT";
            if(!exists("SELECT EXISTS(SELECT 1 FROM lot_capabilities WHERE lot_id=? AND capability=? AND enabled)",c.lot(),cap))
                return blocked(Reason.CHANNEL_UNAVAILABLE);
            Reason benefit=benefitConflict(c);if(benefit!=null)return blocked(benefit);
            long cash=0;
            if(channel==Channel.CASH){
                if(c.cashStep()<1)return blocked(Reason.UNSAFE_CASH_AMOUNT);
                long remainder=c.base()%c.cashStep();cash=remainder==0?0:c.cashStep()-remainder;
                if(cash>MAX_SAFE_VND-c.base())return blocked(Reason.UNSAFE_CASH_AMOUNT);
            }
            requireCurrent(c,acceptedClaim);
            // Rounding difference is separately recorded, not parking revenue.
            return new Assessment(Reason.ELIGIBLE_SIMPLE_PRICE,new Price(quote,session,c.lot(),c.tariff(),c.tariffVersion(),
                    c.issued(),c.expires(),c.policyVersion(),c.grace(),channel,c.base(),0,0,c.base(),cash,c.base()+cash));
    }
    private Reason benefitConflict(Context c){
        if(c.sessionComponents())return Reason.SESSION_COMPONENTS_PRESENT;
        if(exists("SELECT EXISTS(SELECT 1 FROM payments WHERE session_id=?)",c.session())||exists("""
                SELECT EXISTS(SELECT 1 FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE w.user_id=?
                    AND (wt.entry_key LIKE ? OR wt.entry_key LIKE ?))
                """,c.user(),"go-pay-"+c.session()+"-%","pay-session-"+c.session()+"-%"))return Reason.PRIOR_PAYMENT;
        return modeledBenefitConflict(jdbc,c.session(),c.lot(),c.user(),c.vehicle(),c.plate(),c.vehicleType(),c.entry(),c.expires());
    }

    /** Same conservative modeled-rights predicates for initial and late read snapshots.
     * Prior-payment and session-component checks remain separate and unchanged. */
    static Reason modeledBenefitConflict(JdbcTemplate jdbc,UUID session,UUID lot,UUID user,UUID vehicle,String plate,
                                         String vehicleType,Instant entry,Instant endExclusive){
        // Ambiguous status/partial rights are unsupported, not silently ignored.
        // Evaluate overlaps from entry through validity of the quote, plus all
        // attached redemptions. Never decide an unsupported benefit's value.
        if(exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM monthly_passes m LEFT JOIN vehicles v ON v.id=m.vehicle_id
                    LEFT JOIN resident_vehicle_links rvl ON rvl.id=m.resident_vehicle_link_id
                    WHERE m.lot_id=? AND m.valid_from<? AND m.valid_until>?
                      AND (m.user_id=? OR m.vehicle_id=? OR v.plate_normalized=? OR rvl.plate_normalized=?
                           OR (m.user_id IS NULL AND m.vehicle_id IS NULL)))
                """,lot,Timestamp.from(endExclusive),Timestamp.from(entry),user,vehicle,plate,plate))return Reason.MONTHLY_PASS;
        if(exists(jdbc,"SELECT EXISTS(SELECT 1 FROM combo_redemptions WHERE session_id=?)",session)||exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM user_combos u JOIN combo_plans p ON p.id=u.plan_id
                    WHERE u.user_id=? AND (p.lot_id IS NULL OR p.lot_id=?) AND p.vehicle_type=? AND u.remaining_turns>0 AND u.expires_at>?)
                """,user,lot,vehicleType,Timestamp.from(entry)))return Reason.COMBO;
        if(exists(jdbc,"SELECT EXISTS(SELECT 1 FROM parking_addons WHERE session_id=?)",session))return Reason.ADDON;
        if(exists(jdbc,"SELECT EXISTS(SELECT 1 FROM promotion_redemptions WHERE session_id=?)",session)||exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM promotions p WHERE (p.scope='PLATFORM' OR p.lot_id=?) AND p.active AND p.valid_from<? AND p.valid_until>?)
                """,lot,Timestamp.from(endExclusive),Timestamp.from(entry))||exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM user_vouchers v JOIN promotions p ON p.id=v.promotion_id
                  WHERE v.user_id=? AND (p.scope='PLATFORM' OR p.lot_id=?) AND v.expires_at>?)
                """,user,lot,Timestamp.from(entry)))return Reason.PROMOTION_OR_VOUCHER;
        // Existing resident/visitor/corporate links require their own verified
        // effective-date/benefit precedence, so reject potentially relevant links.
        if(exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM resident_profiles p WHERE p.lot_id=? AND p.user_id=?) OR
                       EXISTS(SELECT 1 FROM resident_vehicle_links r WHERE r.lot_id=? AND (r.vehicle_id=? OR r.plate_normalized=?)) OR
                       EXISTS(SELECT 1 FROM visitor_permissions v WHERE v.lot_id=? AND v.valid_from<? AND v.valid_until>?)
                """,lot,user,lot,vehicle,plate,lot,Timestamp.from(endExclusive),Timestamp.from(entry)))return Reason.RESIDENT_OR_VISITOR;
        if(exists(jdbc,"""
                SELECT EXISTS(SELECT 1 FROM corporate_vehicles v JOIN corporate_contracts cc ON cc.id=v.contract_id
                    WHERE cc.lot_id=? AND (v.vehicle_id=? OR v.plate_normalized=?))
                """,lot,vehicle,plate))return Reason.CORPORATE;
        return null;
    }
    private boolean exists(String sql,Object...args){return exists(jdbc,sql,args);}
    private static boolean exists(JdbcTemplate jdbc,String sql,Object...args){return Boolean.TRUE.equals(jdbc.queryForObject(sql,Boolean.class,args));}
    private void requireCurrent(Context c,UUID acceptedClaim){Instant now=now();if(c.superseded()||(c.claimKey()!=null&&!c.claimKey().equals(acceptedClaim))||now.isBefore(c.issued())||!now.isBefore(c.expires()))
        throw new ApiException(ErrorCode.VERSION_CONFLICT);}
    private static Assessment blocked(Reason reason){return new Assessment(reason,null);}
    private static Instant at(ResultSet rs,String column)throws SQLException{Timestamp t=rs.getTimestamp(column);return t==null?null:t.toInstant();}
    private static UUID id(ResultSet rs,String column)throws SQLException{return rs.getObject(column,UUID.class);}
    private static Context context(ResultSet rs,int n)throws SQLException{
        return new Context(id(rs,"id"),id(rs,"session_id"),id(rs,"lot_id"),id(rs,"user_id"),id(rs,"vehicle_id"),rs.getString("plate_normalized"),
                rs.getString("vehicle_type"),id(rs,"tariff_id"),rs.getInt("tariff_version"),at(rs,"entry_at"),at(rs,"issued_at"),at(rs,"expires_at"),
                rs.getInt("block_minutes"),rs.getLong("block_price_vnd"),rs.getLong("base_amount_vnd"),rs.getInt("grace_minutes"),rs.getInt("exit_grace_minutes"),
                rs.getInt("current_cash_step"),rs.getObject("pricing_policy_version",Long.class),rs.getObject("cash_rounding_step",Integer.class),
                rs.getObject("lot_config_version",Long.class),rs.getLong("config_version"),rs.getString("booked_pricing_policy"),rs.getLong("booked_pricing_policy_version"),id(rs,"booked_pricing_policy_actor"),
                at(rs,"booked_pricing_policy_at"),at(rs,"superseded_at")!=null,id(rs,"claim_key"),rs.getBoolean("session_components"));
    }
}