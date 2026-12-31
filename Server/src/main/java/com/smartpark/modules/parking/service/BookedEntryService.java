package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.PlateNormalizer;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Internal operator-confirmed booked admission, not an HTTP endpoint or runtime bean.
 * Fee finalization and the physical/evidence UI contract must be approved before
 * any production caller is wired. No barrier command, payment or evidence upload.
 */
public final class BookedEntryService {
    public enum EvidenceState { PENDING_UPLOAD, MISSING_MANUAL }
    public record Command(String entryQr,UUID gateId,String actualPlate,VehicleType actualVehicleType,
                          boolean physicalConfirmed,EvidenceState evidenceState,String missingEvidenceReason){}
    public record Confirmed(UUID sessionId,UUID reservationId,UUID tariffId,int tariffVersion,
                            String pricingStatus,EvidenceState evidenceState){}
    private record RegisteredVehicle(UUID id,UUID owner,VehicleType type,boolean theftLocked){}
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final EntryQrService qr;
    private final ParkingTariffCatalog catalog;
    private final ParkingTariffQuoteService quotes;
    private final AuditService audit;
    private final Clock clock;

    public BookedEntryService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
            EntryQrService qr,ParkingTariffCatalog catalog,ParkingTariffQuoteService quotes,AuditService audit,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.tx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.auth=Objects.requireNonNull(auth);this.qr=Objects.requireNonNull(qr);this.catalog=Objects.requireNonNull(catalog);
        this.quotes=Objects.requireNonNull(quotes);this.audit=Objects.requireNonNull(audit);this.clock=Objects.requireNonNull(clock);
    }
    public Confirmed recordConfirmed(UUID lot,Command command){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        if(command==null||!command.physicalConfirmed()||command.gateId()==null||command.actualVehicleType()==null||command.evidenceState()==null)
            throw invalid("Cần xác nhận xe đã vào thực tế, cổng, loại xe và trạng thái ảnh.");
        String plate;
        try{plate=PlateNormalizer.normalize(command.actualPlate());}catch(IllegalArgumentException e){throw invalid("Biển số thực tế không hợp lệ.");}
        String missing=command.missingEvidenceReason()==null?"":command.missingEvidenceReason().trim();
        if(command.evidenceState()==EvidenceState.MISSING_MANUAL&&(missing.length()<5||missing.length()>300))
            throw invalid("Cần lý do thiếu ảnh từ 5 đến 300 ký tự.");
        if(command.evidenceState()==EvidenceState.PENDING_UPLOAD&&!missing.isEmpty())
            throw invalid("Ảnh chưa tải lên không phải là ngoại lệ thiếu ảnh.");
        try{return tx.execute(status->{
            // Non-consuming preview identifies class before any capacity lock. The
            // reservation/hold/token are revalidated under row locks below.
            var preview=qr.verify(lot,command.entryQr());
            if(preview.vehicleType()!=command.actualVehicleType())throw conflict("Loại xe thực tế khác loại xe đã giữ chỗ.");
            var registered=lockActualVehicle(plate);
            if(registered!=null&&registered.theftLocked())throw new ApiException(ErrorCode.FORBIDDEN,"Biển số đang bị khóa chống trộm.");
            if(registered!=null&&registered.type()!=command.actualVehicleType())throw conflict("Loại xe thực tế không khớp hồ sơ biển số.");

            // NO KEY UPDATE protects lot config/status, compatible with FK KEY SHARE
            // used by legacy entry and reservation insert. Capacity is locked before
            // reservation/hold/token; existing cancellation/expiry does not lock capacity.
            var lotRows=jdbc.queryForList("SELECT status FROM lots WHERE id=? FOR NO KEY UPDATE",String.class,lot);
            if(lotRows.isEmpty())throw new ApiException(ErrorCode.NOT_FOUND);
            if(!"ACTIVE".equals(lotRows.getFirst()))throw new ApiException(ErrorCode.FORBIDDEN);
            var capabilities=Set.copyOf(jdbc.queryForList("SELECT capability FROM lot_capabilities WHERE lot_id=? AND enabled=true",String.class,lot));
            if(!capabilities.contains("MANUAL_ENTRY")||!capabilities.contains("QR_SCAN"))throw conflict("Bãi chưa cho phép xác nhận thủ công bằng QR.");
            if(command.evidenceState()==EvidenceState.PENDING_UPLOAD&&!capabilities.contains("PHOTO_CAPTURE"))
                throw conflict("Bãi chưa bật chụp ảnh; cần khai báo lý do thiếu ảnh.");
            var caps=jdbc.queryForList("SELECT capacity FROM lot_capacities WHERE lot_id=? AND vehicle_type=? FOR UPDATE",
                    Integer.class,lot,command.actualVehicleType().name());
            if(caps.size()!=1||caps.getFirst()<=0)throw new ApiException(ErrorCode.CAPACITY_FULL);
            var gates=jdbc.queryForList("SELECT id FROM gates WHERE id=? AND lot_id=? AND status='ACTIVE' AND direction IN ('ENTRY','BOTH') FOR SHARE",
                    UUID.class,command.gateId(),lot);
            if(gates.size()!=1)throw invalid("Cổng vào không hoạt động hoặc không thuộc bãi.");
            var locked=qr.lockForPhysicalEntry(lot,command.entryQr(),command.actualVehicleType(),plate);
            Instant now=clock.instant().truncatedTo(ChronoUnit.MICROS);
            var availability=jdbc.queryForList("""
                    SELECT accept_entry FROM lot_availability_versions WHERE lot_id=? AND effective_at<=?
                    ORDER BY effective_at DESC,version DESC LIMIT 1
                    """,Boolean.class,lot,Timestamp.from(now));
            if(!availability.isEmpty()&&!availability.getFirst())throw conflict("Bãi đang tạm ngừng nhận xe.");
            if(jdbc.queryForObject("SELECT count(*) FROM parking_sessions WHERE plate_normalized=? AND status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')",
                    Integer.class,plate)>0)throw conflict("Biển số đã có phiên gửi xe đang hoạt động.");
            if(jdbc.queryForObject("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",Integer.class,locked.reservationId())>0)
                throw conflict("Đặt chỗ đã có phiên gửi xe.");

            // All true capacity commitments read together at the same instant.
            var occupancy=jdbc.queryForMap("""
                    SELECT (SELECT count(*) FROM parking_sessions WHERE lot_id=? AND vehicle_type=?
                            AND status IN ('ACTIVE','AWAITING_PAYMENT','PAID','EXCEPTION')) AS present,
                           (SELECT count(*) FROM capacity_holds WHERE lot_id=? AND vehicle_type=?
                            AND status='HELD' AND expires_at>?) AS held
                    """,lot,locked.vehicleType().name(),lot,locked.vehicleType().name(),Timestamp.from(now));
            long present=((Number)occupancy.get("present")).longValue(),held=((Number)occupancy.get("held")).longValue();
            // Own live hold is converted exactly once: total present+held does not
            // increase. Reject an already overcommitted or missing-hold state.
            if(held<1||present>caps.getFirst()||held>caps.getFirst()-present)throw new ApiException(ErrorCode.CAPACITY_FULL);
            var snapshot=resolveSupportedTariff(lot,locked.vehicleType(),now);
            UUID vehicleId=registered!=null&&registered.owner().equals(locked.userId())?registered.id():null;
            UUID session=UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO parking_sessions(id,lot_id,user_id,vehicle_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,
                        status,entry_at,base_fee,total_fee,vehicle_type,pricing_status,pricing_tariff_version)
                    VALUES(?,?,?,?,?,?,?,?,'ACTIVE',?,0,0,?,'PENDING_CALCULATION',?)
                    """,session,lot,locked.userId(),vehicleId,plate,command.gateId(),snapshot.version().id(),locked.reservationId(),
                    Timestamp.from(now),locked.vehicleType().name(),snapshot.version().version());
            int reserved=jdbc.update("""
                    UPDATE reservations SET status='CHECKED_IN' WHERE id=? AND lot_id=? AND user_id=? AND vehicle_type=?
                      AND status='CONFIRMED' AND hold_until>?
                    """,locked.reservationId(),lot,locked.userId(),locked.vehicleType().name(),Timestamp.from(now));
            int consumed=jdbc.update("""
                    UPDATE capacity_holds SET status='CONSUMED',consumed_at=? WHERE id=? AND reservation_id=? AND lot_id=? AND vehicle_type=?
                      AND status='HELD' AND expires_at>?
                    """,Timestamp.from(now),locked.holdId(),locked.reservationId(),lot,locked.vehicleType().name(),Timestamp.from(now));
            if(reserved!=1||consumed!=1)throw conflict("Đặt chỗ hoặc suất giữ đã thay đổi.");
            qr.consumeAfterConfirmedEntry(locked,session);
            audit.record(actor.userId(),lot,"BOOKED_ENTRY_CONFIRMED","PARKING_SESSION",session,null,
                    Map.of("reservationId",locked.reservationId(),"plate",plate,"vehicleType",locked.vehicleType().name(),
                    "gateId",command.gateId(),"tariffId",snapshot.version().id(),"tariffVersion",snapshot.version().version(),
                    "pricingStatus",ParkingPricingStatus.PENDING_CALCULATION.name(),"evidenceState",command.evidenceState().name(),
                    "physicalConfirmed",true),command.evidenceState()==EvidenceState.MISSING_MANUAL?missing:"Xác nhận xe vào; chưa lưu ảnh vào hệ thống.");
            return new Confirmed(session,locked.reservationId(),snapshot.version().id(),snapshot.version().version(),
                    ParkingPricingStatus.PENDING_CALCULATION.name(),command.evidenceState());
        });}catch(DuplicateKeyException e){throw conflict("Phiên vào cổng hoặc biển số đã được ghi nhận.");}
    }

    private RegisteredVehicle lockActualVehicle(String plate){
        var rows=jdbc.query("""
                SELECT id,owner_user_id,vehicle_type,theft_locked FROM vehicles
                WHERE plate_normalized=? AND deleted_at IS NULL FOR NO KEY UPDATE
                """,(rs,n)->new RegisteredVehicle(rs.getObject("id",UUID.class),rs.getObject("owner_user_id",UUID.class),
                VehicleType.valueOf(rs.getString("vehicle_type")),rs.getBoolean("theft_locked")),plate);
        return rows.isEmpty()?null:rows.getFirst();
    }
    private ParkingTariffCatalog.QuoteSnapshot resolveSupportedTariff(UUID lot,VehicleType type,Instant now){
        try{var snapshot=catalog.resolveWithRules(lot,type,now);quotes.supportedRule(snapshot.version(),snapshot.rules());return snapshot;}
        catch(ParkingTariffCatalog.TariffUnavailable|ParkingTariffQuoteService.QuoteUnavailable e){
            throw conflict("Chưa có biểu phí công bố hợp lệ và quy tắc tính phí được hỗ trợ cho loại xe.");
        }
    }
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
    private static ApiException invalid(String message){return new ApiException(ErrorCode.VALIDATION_ERROR,message);}
}