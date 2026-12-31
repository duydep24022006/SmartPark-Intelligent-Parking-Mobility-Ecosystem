package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal read-only tariff component preview for a pending booked session.
 * Not a payable exit quote: quote TTL/identity, benefits/add-ons, cash rounding,
 * prepayment grace and differential amounts are not yet finalized by policy.
 * No runtime bean/controller, no price freeze, payment, wallet or exit writes.
 */
public final class BookedFeePreviewService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate readTx;
    private final TenantAuthorizationService auth;
    private final ParkingTariffCatalog catalog;
    private final ParkingTariffQuoteService quotes;
    private final Clock clock;

    public BookedFeePreviewService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
            ParkingTariffCatalog catalog,ParkingTariffQuoteService quotes,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);
        this.catalog=Objects.requireNonNull(catalog);this.quotes=Objects.requireNonNull(quotes);this.clock=Objects.requireNonNull(clock);
        this.readTx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.readTx.setReadOnly(true);
        this.readTx.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        // Preview never joins a mutation transaction; session and rule reads
        // must share a stable PostgreSQL snapshot independent of caller state.
        this.readTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public record Preview(UUID sessionId,UUID lotId,VehicleType vehicleType,UUID tariffId,int tariffVersion,
                          Instant entryAt,Instant quoteAt,long baseAmountVnd,int blockMinutes,long blockPriceVnd,String pricingStatus,boolean paymentAuthorized){}
    private record Session(UUID id,UUID lot,VehicleType type,UUID tariffId,Integer tariffVersion,Instant entryAt,
                           String status,String pricingStatus,boolean checkedIn,boolean untouched){}

    public Preview previewForPartner(UUID lotId,UUID sessionId,Instant quoteAt){
        auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return preview(sessionId,lotId,false,quoteAt);
    }
    public Preview previewForGo(UUID sessionId,Instant quoteAt){
        var principal=auth.requireGoUser();
        if(!principal.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        return preview(sessionId,principal.userId(),true,quoteAt);
    }

    private Preview preview(UUID sessionId,UUID scope,boolean go,Instant quoteAt){
        return readTx.execute(status->previewInReadSnapshot(sessionId,scope,go,quoteAt));
    }

    // Package-private reuse for the eligibility service: same database and
    // repeatable-read snapshot, with authorization performed by its caller.
    Preview previewInReadSnapshot(UUID sessionId,UUID scope,boolean go,Instant quoteAt){
        if(!TransactionSynchronizationManager.isActualTransactionActive()||
                !TransactionSynchronizationManager.isCurrentTransactionReadOnly()||
                !TransactionSynchronizationManager.hasResource(jdbc.getDataSource())||
                !Objects.equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel(),TransactionDefinition.ISOLATION_REPEATABLE_READ))
            throw new IllegalStateException("Fee preview requires an isolated repeatable-read snapshot");
        return calculateInCurrentTransaction(sessionId,scope,go,quoteAt);
    }

    // Caller must already hold the complete-price claim locks. This path
    // deliberately uses the same write transaction, not REQUIRES_NEW.
    Preview previewInLockedWrite(UUID sessionId,UUID scope,boolean go,Instant quoteAt){
        requireWriteTransaction(jdbc);
        return calculateInCurrentTransaction(sessionId,scope,go,quoteAt);
    }

    static void requireWriteTransaction(JdbcTemplate jdbc){
        if(!TransactionSynchronizationManager.isActualTransactionActive()||TransactionSynchronizationManager.isCurrentTransactionReadOnly()||
                !TransactionSynchronizationManager.hasResource(jdbc.getDataSource())||
                !Objects.equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel(),TransactionDefinition.ISOLATION_READ_COMMITTED))
            throw new IllegalStateException("Complete price claim requires the caller READ_COMMITTED write transaction");
    }

    private Preview calculateInCurrentTransaction(UUID sessionId,UUID scope,boolean go,Instant quoteAt){
        if(go){
            var actor=auth.requireGoUser();
            if(!actor.hasPlatformRole(RoleName.DRIVER)||!actor.userId().equals(scope))throw new ApiException(ErrorCode.FORBIDDEN);
        }else auth.requirePartnerLotAccess(scope,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        if(sessionId==null)throw invalid("Thiếu mã phiên gửi xe.");
        try{ParkingTariffCatalog.requireMicrosecond(quoteAt);}
        catch(IllegalArgumentException|NullPointerException e){throw invalid("Thời điểm tính thử phải có độ chính xác tối đa microsecond.");}
        if(quoteAt.isAfter(clock.instant().truncatedTo(ChronoUnit.MICROS)))throw invalid("Không tính thử phí tại thời điểm trong tương lai.");
            // The two fixed predicates, chosen only by the authorized server
            // method, never take an arbitrary SQL identifier from input.
            var rows=jdbc.query("""
                    SELECT ps.id,ps.lot_id,ps.vehicle_type,ps.tariff_id,ps.pricing_tariff_version,
                           ps.entry_at,ps.status,ps.pricing_status,ps.paid_at,ps.exit_at,ps.pricing_finalized_at,
                           (r.id IS NOT NULL AND r.status='CHECKED_IN' AND r.user_id=ps.user_id
                             AND r.lot_id=ps.lot_id AND r.vehicle_type=ps.vehicle_type) AS checked_in
                    FROM parking_sessions ps LEFT JOIN reservations r ON r.id=ps.reservation_id
                    WHERE ps.id=? AND
                    """+(go?" ps.user_id=?":" ps.lot_id=?"),(rs,n)->new Session(
                    rs.getObject("id",UUID.class),rs.getObject("lot_id",UUID.class),VehicleType.valueOf(rs.getString("vehicle_type")),
                    rs.getObject("tariff_id",UUID.class),rs.getObject("pricing_tariff_version",Integer.class),rs.getTimestamp("entry_at").toInstant(),
                    rs.getString("status"),rs.getString("pricing_status"),rs.getBoolean("checked_in"),
                    rs.getTimestamp("paid_at")==null&&rs.getTimestamp("exit_at")==null&&rs.getTimestamp("pricing_finalized_at")==null),
                    sessionId,scope);
            if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
            Session session=rows.getFirst();
            if(!ParkingPricingStatus.PENDING_CALCULATION.name().equals(session.pricingStatus())||
                    !("ACTIVE".equals(session.status())||"AWAITING_PAYMENT".equals(session.status()))||
                    !session.checkedIn()||!session.untouched()||session.tariffVersion()==null)
                throw conflict("Phiên không còn ở trạng thái chờ tính phí.");
            if(quoteAt.isBefore(session.entryAt()))throw invalid("Thời điểm tính thử không được trước thời điểm xe vào.");
            var snapshot=findPinned(session);
            try{
                var rule=quotes.supportedRule(snapshot.version(),snapshot.rules());
                var quote=quotes.preview(snapshot.version(),snapshot.rules(),session.entryAt(),quoteAt);
                return new Preview(session.id(),session.lot(),session.type(),snapshot.version().id(),snapshot.version().version(),
                        session.entryAt(),quoteAt,quote.amountVnd(),rule.blockMinutes(),rule.priceVnd(),session.pricingStatus(),false);
            }catch(ParkingTariffQuoteService.QuoteUnavailable e){
                if(e.failure()==ParkingTariffQuoteService.Failure.UNSAFE_AMOUNT)throw invalid("Số tiền tính thử vượt giới hạn biểu diễn chính xác.");
                throw conflict("Biểu phí đã ghim không hỗ trợ tính thử: "+e.failure().name());
            }catch(ArithmeticException|IllegalArgumentException e){
                throw invalid("Thời lượng hoặc số tiền tính thử không hợp lệ.");
            }
    }

    private ParkingTariffCatalog.ManagementSnapshot findPinned(Session session){
        try{
            var snapshot=catalog.findForLot(session.lot(),session.tariffId());
            var tariff=snapshot.version();
            // The admission-time pin, not whatever is currently published,
            // governs the entire calculation. Archiving is valid; draft is not.
            if(tariff.version()!=session.tariffVersion()||tariff.vehicleType()!=session.type()||
                    !("PUBLISHED".equals(snapshot.status())||"ARCHIVED".equals(snapshot.status()))||
                    tariff.effectiveFrom()==null||tariff.effectiveFrom().isAfter(session.entryAt())||
                    (tariff.effectiveTo()!=null&&!tariff.effectiveTo().isAfter(session.entryAt())))
                throw conflict("Biểu phí đã ghim không khớp phiên gửi xe.");
            return snapshot;
        }catch(ParkingTariffCatalog.TariffUnavailable e){throw conflict("Không tìm thấy biểu phí đã ghim thuộc bãi xe.");}
    }
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
    private static ApiException invalid(String message){return new ApiException(ErrorCode.VALIDATION_ERROR,message);}
}