package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/**
 * Internal A08/UC31 lifecycle for the supported all-day ELAPSED_BLOCK tariff only.
 * All writers in this lifecycle acquire the lot row first; same-lot versions and
 * schedules serialize. Published rules are immutable through this service.
 * The management HTTP adapter uses expected rule values to reject stale draft edits and publication.
 */
public final class ParkingTariffPublicationService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final AuditService audit;
    private final Clock clock;

    public ParkingTariffPublicationService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,AuditService audit,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.tx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.auth=Objects.requireNonNull(auth);this.audit=Objects.requireNonNull(audit);this.clock=Objects.requireNonNull(clock);
    }

    public record Draft(UUID id,int version) {}
    public record ExpectedRule(int blockMinutes,long priceVnd) {}
    public record Published(UUID id,int version,Instant effectiveFrom) {}
    private record DraftRow(UUID id,VehicleType type,int version,String status,int free,Long cap,Instant from,Instant to) {}
    private record Window(UUID id,Instant from,Instant to) {}

    public Draft createDraft(UUID lot,VehicleType type,int blockMinutes,long priceVnd,String reason){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER);
        validateInput(blockMinutes,priceVnd);String why=reason(reason);
        if(type==null)throw invalid("Thiếu loại phương tiện.");
        return tx.execute(status->{
            lockLot(lot);requireConfiguredType(lot,type);
            int next=Math.addExact(jdbc.queryForObject("SELECT COALESCE(MAX(version),0) FROM tariffs WHERE lot_id=? AND vehicle_type=?",Integer.class,lot,type.name()),1);
            UUID id=UUID.randomUUID();
            jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,?,?,'DRAFT')",id,lot,type.name(),next);
            insertRule(id,blockMinutes,priceVnd);
            audit.record(actor.userId(),lot,"TARIFF_DRAFT_CREATED","TARIFF",id,null,ruleSnapshot(type,next,blockMinutes,priceVnd),why);
            return new Draft(id,next);
        });
    }

    public Draft replaceDraft(UUID lot,UUID id,int blockMinutes,long priceVnd,String reason){
        return replaceDraft(lot,id,blockMinutes,priceVnd,reason,null);
    }
    public Draft replaceDraft(UUID lot,UUID id,int blockMinutes,long priceVnd,String reason,ExpectedRule expected){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER);
        validateInput(blockMinutes,priceVnd);String why=reason(reason);
        return tx.execute(status->{
            lockLot(lot);var row=lockedDraft(lot,id);requireConfiguredType(lot,row.type());checkExpected(row,expected);
            var before=Map.<String,Object>of("version",row.version(),"rules",jdbc.queryForList(
                    "SELECT rule_type,block_minutes,price FROM tariff_rules WHERE tariff_id=?",id));
            jdbc.update("DELETE FROM tariff_rules WHERE tariff_id=?",id);
            insertRule(id,blockMinutes,priceVnd);
            audit.record(actor.userId(),lot,"TARIFF_DRAFT_UPDATED","TARIFF",id,before,ruleSnapshot(row.type(),row.version(),blockMinutes,priceVnd),why);
            return new Draft(id,row.version());
        });
    }

    public Published publish(UUID lot,UUID id,Instant effectiveFrom,String reason){
        return publish(lot,id,effectiveFrom,reason,null);
    }
    public Published publish(UUID lot,UUID id,Instant effectiveFrom,String reason,ExpectedRule expected){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER);
        String why=reason(reason);
        if(effectiveFrom==null||!effectiveFrom.equals(effectiveFrom.truncatedTo(ChronoUnit.MICROS)))
            throw invalid("Ngày hiệu lực phải có độ chính xác tối đa microsecond.");
        return tx.execute(status->{
            lockLot(lot);
            Instant now=clock.instant().truncatedTo(ChronoUnit.MICROS);
            if(effectiveFrom.isBefore(now))throw invalid("Không công bố biểu phí hồi tố.");
            var row=lockedDraft(lot,id);requireConfiguredType(lot,row.type());validateStoredDraft(row);checkExpected(row,expected);
            var windows=jdbc.query("""
                    SELECT id,effective_from,effective_to FROM tariffs
                    WHERE lot_id=? AND vehicle_type=? AND status='PUBLISHED'
                    ORDER BY effective_from NULLS FIRST,id FOR UPDATE
                    """,(rs,n)->new Window(rs.getObject("id",UUID.class),
                    instant(rs.getTimestamp("effective_from")),instant(rs.getTimestamp("effective_to"))),
                    lot,row.type().name());
            Window prior=null;
            for(Window w:windows){
                if(w.from()==null||(w.to()!=null&&!w.to().isAfter(w.from()))||
                        (prior!=null&&(prior.to()==null||prior.to().isAfter(w.from()))))
                    throw conflict("Lịch biểu phí hiện hữu chưa hợp lệ; cần đối chiếu trước khi công bố.");
                if(!effectiveFrom.isAfter(w.from()))throw conflict("Không ghi đè biểu phí đã công bố hoặc đã lên lịch.");
                prior=w;
            }
            if(prior!=null&&prior.to()!=null&&prior.to().isAfter(effectiveFrom))
                throw conflict("Ngày hiệu lực chồng với biểu phí hiện hữu.");
            // Close only the previous open-ended interval. Never edit its prices/rules.
            if(prior!=null&&prior.to()==null){
                int closed=jdbc.update("UPDATE tariffs SET effective_to=? WHERE id=? AND lot_id=? AND status='PUBLISHED' AND effective_to IS NULL",
                        Timestamp.from(effectiveFrom),prior.id(),lot);
                if(closed!=1)throw conflict("Lịch biểu phí đã thay đổi.");
                audit.record(actor.userId(),lot,"TARIFF_WINDOW_CLOSED","TARIFF",prior.id(),
                        Map.of("openEnded",true),Map.of("effectiveTo",effectiveFrom.toString()),why);
            }
            int published=jdbc.update("UPDATE tariffs SET status='PUBLISHED',effective_from=? WHERE id=? AND lot_id=? AND status='DRAFT'",
                    Timestamp.from(effectiveFrom),id,lot);
            if(published!=1)throw conflict("Biểu phí đã thay đổi.");
            audit.record(actor.userId(),lot,"TARIFF_PUBLISHED","TARIFF",id,
                    Map.of("status","DRAFT"),Map.of("status","PUBLISHED","version",row.version(),
                    "vehicleType",row.type().name(),"effectiveFrom",effectiveFrom.toString()),why);
            return new Published(id,row.version(),effectiveFrom);
        });
    }

    private void lockLot(UUID lot){
        if(jdbc.queryForList("SELECT id FROM lots WHERE id=? FOR UPDATE",UUID.class,lot).isEmpty())
            throw new ApiException(ErrorCode.NOT_FOUND);
    }
    private void requireConfiguredType(UUID lot,VehicleType type){
        if(jdbc.queryForObject("SELECT count(*) FROM lot_capacities WHERE lot_id=? AND vehicle_type=?",Integer.class,lot,type.name())!=1)
            throw invalid("Loại phương tiện chưa được cấu hình tại bãi.");
    }
    private DraftRow lockedDraft(UUID lot,UUID id){
        var rows=jdbc.query("""
                SELECT id,vehicle_type,version,status,free_minutes,daily_cap,effective_from,effective_to
                FROM tariffs WHERE lot_id=? AND id=? FOR UPDATE
                """,(rs,n)->new DraftRow(rs.getObject("id",UUID.class),VehicleType.valueOf(rs.getString("vehicle_type")),
                rs.getInt("version"),rs.getString("status"),rs.getInt("free_minutes"),rs.getObject("daily_cap",Long.class),
                instant(rs.getTimestamp("effective_from")),instant(rs.getTimestamp("effective_to"))),lot,id);
        if(rows.isEmpty())throw new ApiException(ErrorCode.NOT_FOUND);
        var row=rows.getFirst();
        if(!"DRAFT".equals(row.status()))throw conflict("Chỉ được sửa hoặc công bố biểu phí nháp.");
        return row;
    }
    private void checkExpected(DraftRow row,ExpectedRule expected){
        if(expected==null)return;
        validateInput(expected.blockMinutes(),expected.priceVnd());
        validateStoredDraft(row);
        int matching=jdbc.queryForObject("SELECT count(*) FROM tariff_rules WHERE tariff_id=? AND block_minutes=? AND price=?",Integer.class,row.id(),expected.blockMinutes(),expected.priceVnd());
        if(matching!=1)throw conflict("Biểu phí nháp đã thay đổi; vui lòng tải lại trước khi tiếp tục.");
    }
    private void validateStoredDraft(DraftRow row){
        if(row.free()!=0||row.cap()!=null||row.from()!=null||row.to()!=null)throw invalid("Cấu hình nháp chưa được hỗ trợ.");
        int total=jdbc.queryForObject("SELECT count(*) FROM tariff_rules WHERE tariff_id=?",Integer.class,row.id());
        int valid=jdbc.queryForObject("""
                SELECT count(*) FROM tariff_rules WHERE tariff_id=? AND rule_type=? AND day_mask=127
                  AND start_time IS NULL AND end_time IS NULL AND holiday_date IS NULL AND priority=0
                  AND block_minutes>0 AND price BETWEEN 0 AND ?
                """,Integer.class,row.id(),ParkingTariffQuoteService.ELAPSED_BLOCK,MAX_SAFE_VND);
        if(total!=1||valid!=1)throw invalid("Biểu phí phải có đúng một quy tắc tính theo mốc thời gian cả ngày.");
    }
    private void insertRule(UUID id,int block,long price){
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,day_mask,block_minutes,price) VALUES(?,?,127,?,?)",
                id,ParkingTariffQuoteService.ELAPSED_BLOCK,block,price);
    }
    private static Map<String,Object> ruleSnapshot(VehicleType type,int version,int block,long price){
        return Map.of("vehicleType",type.name(),"version",version,"ruleType",ParkingTariffQuoteService.ELAPSED_BLOCK,
                "blockMinutes",block,"priceVnd",price);
    }
    private static Instant instant(Timestamp t){return t==null?null:t.toInstant();}
    private static void validateInput(int block,long price){if(block<=0||price<0||price>MAX_SAFE_VND)throw invalid("Mốc thời gian phải dương và giá không âm.");}
    private static String reason(String reason){
        String value=reason==null?"":reason.trim();if(value.length()<5||value.length()>300)throw invalid("Lý do cần từ 5 đến 300 ký tự.");return value;
    }
    private static ApiException invalid(String message){return new ApiException(ErrorCode.VALIDATION_ERROR,message);}
    private static ApiException conflict(String message){return new ApiException(ErrorCode.VERSION_CONFLICT,message);}
}