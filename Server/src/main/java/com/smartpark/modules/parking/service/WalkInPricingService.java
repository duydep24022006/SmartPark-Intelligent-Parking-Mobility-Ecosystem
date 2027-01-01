package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TokenHasher;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;

/**
 * Internal, unregistered pricing prerequisite for ordinary walk-ins only.
 * Does not admit a vehicle, write a session, authorize a payment, confirm a gate,
 * or infer missing pricing components. The future admission caller must perform
 * actual vehicle/identity/gate/capacity checks and persist the returned pin in
 * its same transaction. Preview is a base component, not the payable amount.
 */
public final class WalkInPricingService {
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final ParkingTariffCatalog catalog;
    private final ParkingTariffQuoteService quotes;
    private final Clock clock;
    private final TransactionTemplate readTx;

    public WalkInPricingService(JdbcTemplate jdbc, PlatformTransactionManager manager,
            TenantAuthorizationService auth, ParkingTariffCatalog catalog,
            ParkingTariffQuoteService quotes, Clock clock) {
        this.jdbc=Objects.requireNonNull(jdbc);
        this.auth=Objects.requireNonNull(auth);
        this.catalog=Objects.requireNonNull(catalog);
        this.quotes=Objects.requireNonNull(quotes);
        this.clock=Objects.requireNonNull(clock);
        readTx=new TransactionTemplate(Objects.requireNonNull(manager));
        readTx.setReadOnly(true);
        readTx.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        readTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public record AdmissionPin(UUID lotId, VehicleType vehicleType, UUID tariffId,
                               int tariffVersion, Instant entryAt, String tariffFingerprint) {
        public ParkingPricingStatus pricingStatus(){return ParkingPricingStatus.PENDING_CALCULATION;}
        public Long totalFee(){return null;}
        public boolean paymentAuthorized(){return false;}
    }

    public record BasePreview(UUID sessionId, UUID lotId, VehicleType vehicleType,
                              UUID tariffId, int tariffVersion, Instant entryAt,
                              Instant quoteAt, int blockMinutes, long blockPriceVnd,
                              long baseAmountVnd) {
        public ParkingPricingStatus pricingStatus(){return ParkingPricingStatus.PENDING_CALCULATION;}
        public Long totalFee(){return null;}
        public boolean paymentAuthorized(){return false;}
    }

    private record Session(UUID tariffId, int tariffVersion, VehicleType type, Instant entryAt, String tariffFingerprint) {}

    /** Canonical values and exactly the existing Partner gate UI labels. */
    public static VehicleType parseVehicleType(String raw) {
        if(raw==null||raw.isBlank())throw invalid("Thiếu loại phương tiện.");
        String normalized=raw.trim().toUpperCase(Locale.ROOT);
        return switch(normalized) {
            case "MOTORBIKE", "XE MÁY" -> VehicleType.MOTORBIKE;
            case "CAR", "Ô TÔ CON" -> VehicleType.CAR;
            case "EBIKE", "XE ĐẠP ĐIỆN" -> VehicleType.EBIKE;
            case "BICYCLE" -> VehicleType.BICYCLE;
            case "TRUCK" -> VehicleType.TRUCK;
            default -> throw invalid("Loại phương tiện không được hỗ trợ.");
        };
    }

    /** Caller lock order: lot before capacity/gate/session admission locks.
     * Uses the same lot-row publication lock; time and pin are selected after
     * locking. Caller must not transfer this pin across transactions. */
    public AdmissionPin prepareAdmission(UUID lotId, String rawVehicleType) {
        if(lotId==null)throw invalid("Thiếu mã bãi xe.");
        var actor=auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        VehicleType type=parseVehicleType(rawVehicleType);
        if(!"ACTIVE".equals(lockAdmissionAuthority(lotId,actor)))throw new ApiException(ErrorCode.FORBIDDEN);
        Instant at=now();
        try {
            var snapshot=catalog.resolveWithRules(lotId,type,at);
            var rule=quotes.supportedRule(snapshot.version(),snapshot.rules());
            return new AdmissionPin(lotId,type,snapshot.version().id(),snapshot.version().version(),at,fingerprint(snapshot.version(),rule));
        } catch(ParkingTariffCatalog.TariffUnavailable|ParkingTariffQuoteService.QuoteUnavailable e) {
            throw conflict("Bãi xe chưa có biểu phí công bố hợp lệ cho loại phương tiện này.");
        }
    }

    /** Same lot-row authority as tariff publication, without blocking FK KEY SHARE
     * for concurrent legacy/booked inserts. This is not a cross-system entitlement fence. */
    String lockAdmissionAuthority(UUID lotId,SmartParkPrincipal actor){
        requireAdmissionTransaction();
        try{
            var lots=jdbc.queryForList("SELECT status FROM lots WHERE id=? FOR NO KEY UPDATE NOWAIT",String.class,lotId);
            if(lots.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
            requireLiveRole(actor,lotId,true);
            return lots.getFirst();
        }catch(DataAccessException ex){
            if(BookedCompletePriceClaimService.isContention(ex))throw conflict("Lot pricing authority busy; retry.");
            throw ex;
        }
    }

    /** Server time only. Read the session and pinned rule from one isolated
     * repeatable-read snapshot; never change the pending fee or price state. */
    public BasePreview previewForPartner(UUID lotId, UUID sessionId) {
        if(lotId==null||sessionId==null)throw invalid("Thiếu mã bãi hoặc phiên gửi xe.");
        var actor=auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return readTx.execute(status->preview(actor,lotId,sessionId));
    }

    /** Internal snapshot reuse only, with the same server clock as base preview.
     * Public base preview still owns an independent read snapshot. */
    BasePreview previewInReadSnapshot(UUID lotId,UUID sessionId) {
        if(lotId==null||sessionId==null)throw invalid("Thiếu thông tin tính thử phí.");
        var actor=auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return preview(actor,lotId,sessionId);
    }

    private BasePreview preview(SmartParkPrincipal actor,UUID lotId,UUID sessionId) {
        if(!TransactionSynchronizationManager.isActualTransactionActive()||!TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ||!TransactionSynchronizationManager.hasResource(jdbc.getDataSource())
                ||!Objects.equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel(),TransactionDefinition.ISOLATION_REPEATABLE_READ))
            throw new IllegalStateException("Walk-in preview requires its own read-only REPEATABLE_READ transaction");
        requireLiveRole(actor,lotId,false);
        var rows=jdbc.query("""
                SELECT tariff_id,pricing_tariff_version,vehicle_type,entry_at,walk_in_pricing,reservation_id,
                       pricing_status,status,base_fee,total_fee,paid_at,exit_at,pricing_finalized_at,walk_in_tariff_fingerprint
                FROM parking_sessions WHERE id=? AND lot_id=?
                """,(rs,n)->{
            if(!rs.getBoolean("walk_in_pricing")||rs.getObject("reservation_id")!=null
                    ||!"PENDING_CALCULATION".equals(rs.getString("pricing_status"))
                    ||!("ACTIVE".equals(rs.getString("status"))||"AWAITING_PAYMENT".equals(rs.getString("status")))
                    ||rs.getLong("base_fee")!=0||rs.getLong("total_fee")!=0
                    ||rs.getTimestamp("paid_at")!=null||rs.getTimestamp("exit_at")!=null||rs.getTimestamp("pricing_finalized_at")!=null)
                throw conflict("Phiên không phải lượt gửi thông thường đang chờ tính phí.");
            return new Session(rs.getObject("tariff_id",UUID.class),rs.getInt("pricing_tariff_version"),
                    VehicleType.valueOf(rs.getString("vehicle_type")),rs.getTimestamp("entry_at").toInstant(),rs.getString("walk_in_tariff_fingerprint"));
        },sessionId,lotId);
        if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
        Session session=rows.getFirst();
        Instant at=now();
        if(at.isBefore(session.entryAt()))throw invalid("Thời điểm tính thử không được trước lúc xe vào.");
        try {
            var snapshot=catalog.findForLot(lotId,session.tariffId());
            var tariff=snapshot.version();
            if(tariff.version()!=session.tariffVersion()||tariff.vehicleType()!=session.type()
                    ||!("PUBLISHED".equals(snapshot.status())||"ARCHIVED".equals(snapshot.status()))
                    ||tariff.effectiveFrom()==null||tariff.effectiveFrom().isAfter(session.entryAt())
                    ||(tariff.effectiveTo()!=null&&!tariff.effectiveTo().isAfter(session.entryAt())))
                throw conflict("Biểu phí đã ghim không còn khớp phiên gửi xe.");
            var rule=quotes.supportedRule(tariff,snapshot.rules());
            if(!fingerprint(tariff,rule).equals(session.tariffFingerprint()))
                throw conflict("Nội dung biểu phí đã ghim bị thay đổi; chưa thể tính phí.");
            var amount=quotes.preview(tariff,snapshot.rules(),session.entryAt(),at).amountVnd();
            return new BasePreview(sessionId,lotId,session.type(),tariff.id(),tariff.version(),session.entryAt(),at,
                    rule.blockMinutes(),rule.priceVnd(),amount);
        } catch(ParkingTariffCatalog.TariffUnavailable e) {
            throw conflict("Không tìm thấy biểu phí đã ghim thuộc bãi xe.");
        } catch(ParkingTariffQuoteService.QuoteUnavailable e) {
            if(e.failure()==ParkingTariffQuoteService.Failure.UNSAFE_AMOUNT)throw invalid("Số tiền tính thử vượt giới hạn chính xác.");
            throw conflict("Quy tắc tính thử biểu phí đã ghim không được hỗ trợ.");
        } catch(ArithmeticException|IllegalArgumentException e) {
            throw invalid("Thời lượng hoặc số tiền tính thử không hợp lệ.");
        }
    }

    /** Same database transaction as the protected read. For admission, lock
     * the current user and matching grants; a competing revocation fails closed.
     * Preview is non-authorizing and sees the current repeatable-read snapshot. */
    private void requireLiveRole(SmartParkPrincipal actor,UUID lotId,boolean lock) {
        try {
            var roles=jdbc.queryForList("""
                    SELECT r.role FROM users u JOIN user_roles r ON r.user_id=u.id
                    WHERE u.id=? AND u.status='ACTIVE' AND r.lot_id=? AND r.status='ACTIVE'
                        AND r.role IN ('OWNER','MANAGER','GUARD')
                    """+(lock?" FOR SHARE OF u,r NOWAIT":""),String.class,actor.userId(),lotId);
            if(roles.stream().noneMatch(r->actor.hasLotRole(lotId,RoleName.valueOf(r))))
                throw new ApiException(ErrorCode.FORBIDDEN);
        }catch(DataAccessException e){
            for(Throwable cause=e;cause!=null;cause=cause.getCause())
                if(cause instanceof SQLException sql&&"55P03".equals(sql.getSQLState()))
                    throw conflict("Quyền truy cập đang thay đổi; vui lòng thử lại.");
            throw e;
        }
    }

    /** Versioned canonical hash of the supported, typed rate content. Status
     * and effectiveTo may legitimately change when a tariff is superseded;
     * preview separately verifies the stored admission is in its actual window. */
    private static String fingerprint(ParkingTariffCatalog.Version tariff, ParkingTariffCatalog.Rule rule) {
        return TokenHasher.sha256Hex(String.join("|","WALK_IN_TARIFF_V1",tariff.id().toString(),tariff.lotId().toString(),
                tariff.vehicleType().name(),Integer.toString(tariff.version()),String.valueOf(tariff.effectiveFrom()),
                Integer.toString(tariff.freeMinutes()),String.valueOf(tariff.dailyCap()),Long.toString(tariff.lostTicketFee()),
                rule.id().toString(),rule.type(),Integer.toString(rule.dayMask()),String.valueOf(rule.startTime()),
                String.valueOf(rule.endTime()),String.valueOf(rule.blockMinutes()),Long.toString(rule.priceVnd()),
                Integer.toString(rule.priority()),String.valueOf(rule.holidayDate())));
    }

    private void requireAdmissionTransaction() {
        if(!TransactionSynchronizationManager.isActualTransactionActive()||TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ||!TransactionSynchronizationManager.hasResource(jdbc.getDataSource())
                ||!Objects.equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel(),TransactionDefinition.ISOLATION_READ_COMMITTED))
            throw new IllegalStateException("Walk-in tariff pin requires caller READ_COMMITTED write transaction");
    }

    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
    private static ApiException invalid(String message){return new ApiException(ErrorCode.VALIDATION_ERROR,message);}
}
