package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.PessimisticLockingFailureException;
import java.sql.SQLException;
import java.util.Set;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.Objects;
import java.util.UUID;

/** Internal, unregistered Go wallet price claim. This is not authorization to
 * debit a wallet, record payment, finalize the session or allow exit.
 *
 * All price reads and the quote claim join the caller's READ_COMMITTED write
 * transaction. Row locks protect actor, session/provenance, wallet and lot.
 * Existing benefit writers do not share a universal lot lock; therefore
 * a short SHARE NOWAIT lock on the existing modeled-benefit input tables
 * prevents phantom inserts/updates before the claim commits. This is a
 * conservative internal prerequisite, not a scalable production rollout:
 * replace the broad locks with a reviewed common entitlement-write lock
 * before enabling settlement. Concurrent writes cause a fail-closed retry.
 */
public final class BookedCompletePriceClaimService {
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final BookedPayableQuoteEligibilityService eligibility;
    private final BookedBaseQuoteService bases;
    private record Admission(UUID lot,UUID reservation,String type){}
    public record ClaimedPrice(UUID claimKey,BookedPayableQuoteEligibilityService.Price price){
        public boolean paymentAuthorized(){return false;}
    }
    public BookedCompletePriceClaimService(JdbcTemplate jdbc,TenantAuthorizationService auth,
            BookedPayableQuoteEligibilityService eligibility,BookedBaseQuoteService bases){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);
        this.eligibility=Objects.requireNonNull(eligibility);this.bases=Objects.requireNonNull(bases);
    }
    public ClaimedPrice claimGoWallet(UUID session,UUID quote,UUID claimKey){
        var price=assessGoWalletLocked(session,quote,claimKey);
        var claimed=bases.claimGoInLockedWrite(session,quote,claimKey);
        if(!claimed.id().equals(price.quoteId())||claimed.baseAmountVnd()!=price.baseAmountVnd())
            throw conflict("Complete/base quote mismatch");
        return new ClaimedPrice(claimKey,price);
    }

    // Lock and assess before PIN. Rejected PIN must not claim or mutate price.
    BookedPayableQuoteEligibilityService.Price assessGoWalletLocked(UUID session,UUID quote,UUID claimKey){
        BookedFeePreviewService.requireWriteTransaction(jdbc);
        var actor=auth.requireGoUser();if(!actor.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        if(session==null||quote==null||claimKey==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        try{
            // Session first matches existing wallet payment and QR quote locks.
            var rows=jdbc.query("""
                    SELECT lot_id,reservation_id,vehicle_type,status,pricing_status,paid_at,exit_at
                    FROM parking_sessions WHERE id=? AND user_id=? FOR UPDATE NOWAIT
                    """,(rs,n)->{
                if(!"PENDING_CALCULATION".equals(rs.getString("pricing_status"))||
                        !("ACTIVE".equals(rs.getString("status"))||"AWAITING_PAYMENT".equals(rs.getString("status")))||
                        rs.getTimestamp("paid_at")!=null||rs.getTimestamp("exit_at")!=null)throw conflict("Session is not pending price calculation");
                return new Admission(rs.getObject("lot_id",UUID.class),rs.getObject("reservation_id",UUID.class),rs.getString("vehicle_type"));
            },session,actor.userId());
            if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
            Admission a=rows.getFirst();
            if(a.reservation()==null)throw conflict("Missing booked admission provenance");
            if(jdbc.queryForList("SELECT id FROM users WHERE id=? AND status='ACTIVE' FOR UPDATE NOWAIT",UUID.class,actor.userId()).size()!=1||
                    jdbc.queryForList("SELECT id FROM user_roles WHERE user_id=? AND role='DRIVER' AND status='ACTIVE' AND lot_id IS NULL FOR SHARE NOWAIT",UUID.class,actor.userId()).size()!=1)
                throw new ApiException(ErrorCode.FORBIDDEN);
            if(jdbc.queryForList("SELECT id FROM wallets WHERE user_id=? FOR UPDATE NOWAIT",UUID.class,actor.userId()).size()!=1)
                throw new ApiException(ErrorCode.NOT_FOUND);
            if(jdbc.queryForList("SELECT id FROM lots WHERE id=? FOR NO KEY UPDATE NOWAIT",UUID.class,a.lot()).size()!=1)throw conflict("Lot missing");
            if(jdbc.queryForList("""
                    SELECT id FROM reservations WHERE id=? AND lot_id=? AND user_id=? AND vehicle_type=? AND status='CHECKED_IN' FOR UPDATE NOWAIT
                    """,UUID.class,a.reservation(),a.lot(),actor.userId(),a.type()).size()!=1||
                    jdbc.queryForList("""
                    SELECT id FROM capacity_holds WHERE reservation_id=? AND lot_id=? AND vehicle_type=? AND status='CONSUMED' AND consumed_at IS NOT NULL FOR SHARE NOWAIT
                    """,UUID.class,a.reservation(),a.lot(),a.type()).size()!=1||
                    jdbc.queryForList("""
                    SELECT id FROM entry_qr_tokens WHERE used_session_id=? AND reservation_id=? AND lot_id=? AND user_id=? AND vehicle_type=?
                        AND used_at IS NOT NULL AND revoked_at IS NULL FOR SHARE NOWAIT
                    """,UUID.class,session,a.reservation(),a.lot(),actor.userId(),a.type()).size()!=1)
                throw conflict("Missing exact confirmed booked entry");
            // Fixed, ordered schema tables read by V019, not client-supplied.
            // SHARE allows other claims but conflicts with any DML. NOWAIT
            // avoids blocking other lots and lock-order inversions with writers.
            jdbc.execute("""
                    LOCK TABLE combo_plans,combo_redemptions,corporate_contracts,corporate_vehicles,
                        lot_capabilities,monthly_passes,parking_addons,promotion_redemptions,promotions,
                        resident_profiles,resident_vehicle_links,tariff_rules,tariffs,user_combos,user_vouchers,vehicles,visitor_permissions
                    IN SHARE MODE NOWAIT
                    """);
            var assessed=eligibility.assessGoForLockedClaim(session,quote,claimKey);
            if(assessed.reason()!=BookedPayableQuoteEligibilityService.Reason.ELIGIBLE_SIMPLE_PRICE||assessed.price()==null)
                throw conflict("Complete price unavailable: "+assessed.reason().name());
            return assessed.price();
        }catch(DataAccessException e){
            // Plain JdbcTemplate may report PostgreSQL NOWAIT as uncategorized;
            // classify only explicit contention SQLSTATEs, not arbitrary DB failures.
            if(e instanceof PessimisticLockingFailureException||isContention(e))throw conflict("Busy pricing inputs; retry without charging");
            throw e;
        }
    }
    static boolean isContention(Throwable failure){
        for(Throwable cause=failure;cause!=null;cause=cause.getCause())
            if(cause instanceof SQLException sql&&sql.getSQLState()!=null&&Set.of("55P03","40001","40P01").contains(sql.getSQLState()))return true;
        return false;
    }
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
}