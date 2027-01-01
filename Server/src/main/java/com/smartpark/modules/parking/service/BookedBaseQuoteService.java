package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal, unregistered lifecycle for a BASE_ONLY fee component snapshot.
 * No payable total, receipt, payment authorization, session finalization or
 * gate/ledger mutation. A future settlement orchestrator must hold the same
 * session lock, validate the complete price and commit the actual payment and
 * finalization together. A base claim alone never unlocks V017's guards.
 */
public final class BookedBaseQuoteService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final BookedFeePreviewService previews;
    private final Clock clock;

    public BookedBaseQuoteService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
                                  BookedFeePreviewService previews,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.tx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.auth=Objects.requireNonNull(auth);this.previews=Objects.requireNonNull(previews);this.clock=Objects.requireNonNull(clock);
    }

    private record Scope(UUID actor,UUID lot,boolean go){String portal(){return go?"GO":"PARTNER";}}
    public record BaseQuote(UUID id,UUID sessionId,UUID lotId,VehicleType vehicleType,UUID tariffId,int tariffVersion,
                            Instant entryAt,Instant issuedAt,Instant expiresAt,int blockMinutes,long blockPriceVnd,
                            long baseAmountVnd,int graceMinutes){public boolean paymentAuthorized(){return false;}}
    private record LotPricing(int grace,long policyVersion,int cashStep,long configVersion){}
    private record Stored(BaseQuote quote,UUID actor,String portal,Instant supersededAt,UUID claimKey,Instant claimedAt){}

    public BaseQuote issueForPartner(UUID lotId,UUID sessionId,UUID requestKey){return issue(partner(lotId),sessionId,requestKey);}
    public BaseQuote issueForGo(UUID sessionId,UUID requestKey){return issue(go(),sessionId,requestKey);}

    private Scope partner(UUID lot){
        var p=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return new Scope(p.userId(),lot,false);
    }
    private Scope go(){
        var p=auth.requireGoUser();if(!p.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        return new Scope(p.userId(),null,true);
    }
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
    private static void required(UUID... values){for(UUID value:values)if(value==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);}

    private BaseQuote issue(Scope scope,UUID session,UUID requestKey){
        required(session,requestKey);
        return tx.execute(status->{
            UUID lot=lockPendingSession(scope,session);
            Instant now=now();
            var replay=jdbc.query("SELECT * FROM booked_base_quotes WHERE session_id=? AND actor_id=? AND actor_portal=? AND request_key=?",
                    BookedBaseQuoteService::stored,session,scope.actor(),scope.portal(),requestKey);
            if(!replay.isEmpty()){
                Stored row=replay.getFirst();requireCurrent(row,now);checkSnapshot(scope,row.quote());requireCurrent(row,now());return row.quote();
            }
            var current=jdbc.query("SELECT * FROM booked_base_quotes WHERE session_id=? AND superseded_at IS NULL",
                    BookedBaseQuoteService::stored,session);
            if(!current.isEmpty()&&current.getFirst().claimKey()!=null&&now.isBefore(current.getFirst().quote().expiresAt()))
                throw conflict("Current base quote already claimed");
            var preview=preview(scope,session,now);
            var config=jdbc.queryForObject("SELECT exit_grace_minutes,booked_pricing_policy_version,cash_rounding_step,config_version FROM lots WHERE id=?",
                    (rs,n)->new LotPricing(rs.getInt(1),rs.getLong(2),rs.getInt(3),rs.getLong(4)),lot);
            int grace=config.grace();
            BaseQuote quote=new BaseQuote(UUID.randomUUID(),session,lot,preview.vehicleType(),preview.tariffId(),preview.tariffVersion(),
                    preview.entryAt(),now,now.plusSeconds(300),preview.blockMinutes(),preview.blockPriceVnd(),preview.baseAmountVnd(),grace);
            if(!now().isBefore(quote.expiresAt()))throw conflict("Base quote expired during calculation");
            jdbc.update("UPDATE booked_base_quotes SET superseded_at=? WHERE session_id=? AND superseded_at IS NULL",Timestamp.from(now),session);
            jdbc.update("""
                    INSERT INTO booked_base_quotes(id,session_id,lot_id,actor_id,actor_portal,request_key,tariff_id,tariff_version,
                        vehicle_type,entry_at,issued_at,expires_at,block_minutes,block_price_vnd,base_amount_vnd,grace_minutes,
                        pricing_policy_version,cash_rounding_step,lot_config_version)
                    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                    """,quote.id(),session,lot,scope.actor(),scope.portal(),requestKey,quote.tariffId(),quote.tariffVersion(),quote.vehicleType().name(),
                    Timestamp.from(quote.entryAt()),Timestamp.from(now),Timestamp.from(quote.expiresAt()),quote.blockMinutes(),quote.blockPriceVnd(),quote.baseAmountVnd(),grace,config.policyVersion(),config.cashStep(),config.configVersion());
            return quote;
        });
    }

    /** Must join the caller's actual settlement transaction. Claiming the base
     * snapshot alone is not settlement; a later rollback restores quote state.
     * Never commits its own claim, never accepts an arbitrary payable amount.
     */
    public BaseQuote claimBaseForPartner(UUID lotId,UUID session,UUID quoteId,UUID claimKey){return claim(partner(lotId),session,quoteId,claimKey,false);}
    public BaseQuote claimBaseForGo(UUID session,UUID quoteId,UUID claimKey){return claim(go(),session,quoteId,claimKey,false);}

    BaseQuote claimGoInLockedWrite(UUID session,UUID quoteId,UUID claimKey){
        BookedFeePreviewService.requireWriteTransaction(jdbc);
        return claim(go(),session,quoteId,claimKey,true);
    }

    private BaseQuote claim(Scope scope,UUID session,UUID quoteId,UUID claimKey,boolean lockedWrite){
        required(session,quoteId,claimKey);
        if(!TransactionSynchronizationManager.isActualTransactionActive()||TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ||!TransactionSynchronizationManager.hasResource(jdbc.getDataSource()))
            throw new IllegalStateException("Base quote claim requires caller's write transaction on this database");
        lockPendingSession(scope,session);
        var rows=jdbc.query("SELECT * FROM booked_base_quotes WHERE id=? AND session_id=? AND actor_id=? AND actor_portal=?",
                BookedBaseQuoteService::stored,quoteId,session,scope.actor(),scope.portal());
        if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
        Stored row=rows.getFirst();Instant now=now();requireCurrent(row,now);checkSnapshot(scope,row.quote(),lockedWrite);requireCurrent(row,now());
        if(row.claimKey()!=null){if(!claimKey.equals(row.claimKey()))throw conflict("Base quote already claimed");return row.quote();}
        // Expiry must still hold after any blocking validation reads.
        now=now();requireCurrent(row,now);
        if(jdbc.update("UPDATE booked_base_quotes SET claim_key=?,claimed_at=? WHERE id=? AND claim_key IS NULL AND superseded_at IS NULL",
                claimKey,Timestamp.from(now),quoteId)!=1)throw conflict("Base quote no longer available");
        return row.quote();
    }

    private UUID lockPendingSession(Scope scope,UUID session){
        var rows=jdbc.query("""
                SELECT lot_id,pricing_status,status,paid_at,exit_at FROM parking_sessions WHERE id=? AND
                """+(scope.go()?" user_id=?":" lot_id=?")+" FOR UPDATE",(rs,n)->{
            if(!"PENDING_CALCULATION".equals(rs.getString("pricing_status"))||
                    !("ACTIVE".equals(rs.getString("status"))||"AWAITING_PAYMENT".equals(rs.getString("status")))||
                    rs.getTimestamp("paid_at")!=null||rs.getTimestamp("exit_at")!=null)throw conflict("Session is not awaiting price calculation");
            return rs.getObject("lot_id",UUID.class);
        },session,scope.go()?scope.actor():scope.lot());
        if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);return rows.getFirst();
    }
    private BookedFeePreviewService.Preview preview(Scope scope,UUID session,Instant at){
        return scope.go()?previews.previewForGo(session,at):previews.previewForPartner(scope.lot(),session,at);
    }
    private void checkSnapshot(Scope scope,BaseQuote quote){checkSnapshot(scope,quote,false);}
    private void checkSnapshot(Scope scope,BaseQuote quote,boolean lockedWrite){
        var p=lockedWrite?previews.previewInLockedWrite(quote.sessionId(),scope.go()?scope.actor():scope.lot(),scope.go(),quote.issuedAt()):preview(scope,quote.sessionId(),quote.issuedAt());
        if(!p.lotId().equals(quote.lotId())||!p.tariffId().equals(quote.tariffId())||p.tariffVersion()!=quote.tariffVersion()||
                p.vehicleType()!=quote.vehicleType()||!p.entryAt().equals(quote.entryAt())||p.blockMinutes()!=quote.blockMinutes()||
                p.blockPriceVnd()!=quote.blockPriceVnd()||p.baseAmountVnd()!=quote.baseAmountVnd())throw conflict("Base tariff snapshot changed");
    }
    private static void requireCurrent(Stored row,Instant now){
        if(row.supersededAt()!=null||now.isBefore(row.quote().issuedAt())||!now.isBefore(row.quote().expiresAt()))
            throw conflict("Base quote expired or superseded");
    }
    private static Instant instant(ResultSet rs,String column)throws SQLException{
        Timestamp value=rs.getTimestamp(column);return value==null?null:value.toInstant();
    }
    private static Stored stored(ResultSet rs,int n)throws SQLException{
        BaseQuote quote=new BaseQuote(rs.getObject("id",UUID.class),rs.getObject("session_id",UUID.class),rs.getObject("lot_id",UUID.class),
                VehicleType.valueOf(rs.getString("vehicle_type")),rs.getObject("tariff_id",UUID.class),rs.getInt("tariff_version"),
                instant(rs,"entry_at"),instant(rs,"issued_at"),instant(rs,"expires_at"),rs.getInt("block_minutes"),rs.getLong("block_price_vnd"),
                rs.getLong("base_amount_vnd"),rs.getInt("grace_minutes"));
        return new Stored(quote,rs.getObject("actor_id",UUID.class),rs.getString("actor_portal"),instant(rs,"superseded_at"),
                rs.getObject("claim_key",UUID.class),instant(rs,"claimed_at"));
    }
}