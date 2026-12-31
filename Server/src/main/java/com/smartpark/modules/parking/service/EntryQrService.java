package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PlateNormalizer;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

/** Booked ENTRY identity only. Verification is not gate authorization or physical passage. */
@Service
public final class EntryQrService {
    private static final String PREFIX="SP-ENTRY-";
    private static final int TTL=60;
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final Clock clock;

    public EntryQrService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.tx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.auth=Objects.requireNonNull(auth);this.clock=Objects.requireNonNull(clock);
    }

    public record Issued(String qrToken,UUID reservationId,UUID lotId,VehicleType vehicleType,
                         Instant issuedAt,Instant expiresAt,long expiresInSeconds,boolean previousInvalidated){}
    /** No account identifier or raw bearer credential is returned to the scanner. */
    public record Verified(UUID reservationId,UUID lotId,VehicleType vehicleType,Instant expiresAt){}
    private record Reservation(UUID id,UUID lot,UUID user,VehicleType type,String status,Instant arrival,Instant until,String lotStatus){}
    private record Hold(UUID id,UUID lot,VehicleType type,Instant expires){}
    private record Token(UUID id,UUID reservation,UUID lot,UUID user,VehicleType type,Instant issued,Instant expires,Instant used,Instant revoked){}

    public Issued issue(UUID reservationId){
        var principal=auth.requireGoUser();
        if(!principal.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        return tx.execute(status->{
            Reservation reservation=lockReservation(reservationId,principal.userId(),true);
            Hold hold=lockHold(reservation.id());
            Instant now=now();
            if(!live(reservation,hold,now))throw new ApiException(ErrorCode.VERSION_CONFLICT,"Đặt chỗ chưa đến giờ nhận xe hoặc không còn hiệu lực.");
            Instant expires=min(now.plusSeconds(TTL),min(reservation.until(),hold.expires()));
            long ttl=Duration.between(now,expires).toSeconds();
            if(ttl<=0)throw new ApiException(ErrorCode.QR_EXPIRED);
            // Every refresh replaces prior unused credentials, including expired ones.
            // Reservation lock + partial unique index prevent two current codes.
            int revoked=jdbc.update("""
                    UPDATE entry_qr_tokens SET revoked_at=?
                    WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL
                    """,Timestamp.from(now),reservation.id());
            String raw=PREFIX+TokenHasher.generateOpaqueToken();
            jdbc.update("""
                    INSERT INTO entry_qr_tokens(user_id,lot_id,reservation_id,vehicle_type,token_hash,issued_at,expires_at)
                    VALUES(?,?,?,?,?,?,?)
                    """,reservation.user(),reservation.lot(),reservation.id(),reservation.type().name(),
                    TokenHasher.sha256Hex(raw),Timestamp.from(now),Timestamp.from(expires));
            return new Issued(raw,reservation.id(),reservation.lot(),reservation.type(),now,expires,ttl,revoked>0);
        });
    }

    /** Single-statement read snapshot; never consumes a code or changes reservation/hold/session state. */
    public Verified verify(UUID lotId,String rawQr){
        auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        String hash=hash(rawQr);
        Instant now=now();
        var rows=jdbc.query("""
                SELECT q.id AS token_id,q.reservation_id,q.lot_id AS token_lot,q.user_id AS token_user,
                       q.vehicle_type AS token_type,q.issued_at,q.expires_at AS token_expires,q.used_at,q.revoked_at,
                       r.lot_id AS reservation_lot,r.user_id AS reservation_user,r.vehicle_type AS reservation_type,
                       r.status AS reservation_status,r.arrival_at,r.hold_until,l.status AS lot_status,
                       h.id AS hold_id,h.lot_id AS hold_lot,h.vehicle_type AS hold_type,h.expires_at AS hold_expires
                FROM entry_qr_tokens q JOIN reservations r ON r.id=q.reservation_id
                JOIN lots l ON l.id=r.lot_id
                LEFT JOIN capacity_holds h ON h.reservation_id=r.id AND h.status='HELD'
                WHERE q.lot_id=? AND q.token_hash=?
                """,(rs,n)->{
            var token=token(rs);
            var reservation=new Reservation(token.reservation(),rs.getObject("reservation_lot",UUID.class),
                    rs.getObject("reservation_user",UUID.class),VehicleType.valueOf(rs.getString("reservation_type")),
                    rs.getString("reservation_status"),instant(rs,"arrival_at"),instant(rs,"hold_until"),rs.getString("lot_status"));
            UUID holdId=rs.getObject("hold_id",UUID.class);
            Hold hold=holdId==null?null:new Hold(holdId,rs.getObject("hold_lot",UUID.class),
                    VehicleType.valueOf(rs.getString("hold_type")),instant(rs,"hold_expires"));
            checkToken(token,reservation,hold,now);
            return new Verified(reservation.id(),reservation.lot(),reservation.type(),token.expires());
        },lotId,hash);
        if(rows.size()!=1)throw invalid();
        return rows.getFirst();
    }

    /**
     * Internal future admission seam. Caller must already be in its physical-entry
     * transaction, not a scan or barrier ACK. Locks reservation then hold then token;
     * no plate lookup or ownership inference. The final operator-confirmed plate is bound.
     */
    static final class LockedEntry {
        private final Object transactionResource;
        private final Token token;
        private final Hold hold;
        private final UUID actorId;
        private final String plate;
        private LockedEntry(Object tx,Token token,Hold hold,UUID actorId,String plate){
            this.transactionResource=tx;this.token=token;this.hold=hold;this.actorId=actorId;this.plate=plate;
        }
        UUID userId(){return token.user();}
        UUID reservationId(){return token.reservation();}
        UUID holdId(){return hold.id();}
        UUID lotId(){return token.lot();}
        VehicleType vehicleType(){return token.type();}
        String plate(){return plate;}
        UUID actorId(){return actorId;}
    }

    LockedEntry lockForPhysicalEntry(UUID lotId,String rawQr,VehicleType actualType,String actualPlate){
        var actor=auth.requirePartnerLotAccess(lotId,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        Object resource=transactionResource();
        String plate;
        try{plate=PlateNormalizer.normalize(actualPlate);}catch(IllegalArgumentException e){throw new ApiException(ErrorCode.VALIDATION_ERROR);}
        String hash=hash(rawQr);
        Token peek=findToken(lotId,hash,false);
        Reservation reservation=lockReservation(peek.reservation(),peek.user(),false);
        Hold hold=lockHold(reservation.id());
        Token token=findToken(lotId,hash,true);
        checkToken(token,reservation,hold,now());
        if(actualType!=reservation.type())throw new ApiException(ErrorCode.VERSION_CONFLICT,"Loại xe thực tế khác loại xe đã giữ chỗ; cần xử lý riêng.");
        return new LockedEntry(resource,token,hold,actor.userId(),plate);
    }

    /**
     * Internal only, not a REST mutation. Future entry integration must create its
     * exact ACTIVE session and convert this reservation/hold in the SAME transaction.
     * A different actual plate is allowed; vehicle_id may be null, but must never
     * falsely attach another account's vehicle. The caller remains responsible for
     * physical confirmation, capacity/fee checks and gate-entry audit.
     */
    void consumeAfterConfirmedEntry(LockedEntry locked,UUID sessionId){
        Objects.requireNonNull(locked);Objects.requireNonNull(sessionId);
        if(transactionResource()!=locked.transactionResource)throw new IllegalStateException("ENTRY proof belongs to another transaction");
        var actor=auth.requirePartnerLotAccess(locked.lotId(),RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        if(!actor.userId().equals(locked.actorId()))throw new ApiException(ErrorCode.FORBIDDEN);
        Instant now=now();
        if(!locked.token.expires().isAfter(now))throw new ApiException(ErrorCode.QR_EXPIRED);
        int exact=jdbc.queryForObject("""
                SELECT count(*) FROM parking_sessions ps
                JOIN reservations r ON r.id=ps.reservation_id
                JOIN capacity_holds h ON h.reservation_id=r.id AND h.id=?
                WHERE ps.id=? AND ps.lot_id=? AND ps.user_id=? AND ps.reservation_id=? AND ps.vehicle_type=?
                  AND ps.plate_normalized=? AND ps.status='ACTIVE' AND ps.entry_at>=? AND ps.entry_at<?
                  AND r.status='CHECKED_IN' AND r.lot_id=ps.lot_id AND r.user_id=ps.user_id AND r.vehicle_type=ps.vehicle_type
                  AND h.status='CONSUMED' AND h.consumed_at IS NOT NULL AND h.lot_id=ps.lot_id AND h.vehicle_type=ps.vehicle_type
                  AND (ps.vehicle_id IS NULL OR EXISTS (SELECT 1 FROM vehicles v WHERE v.id=ps.vehicle_id
                       AND v.owner_user_id=ps.user_id AND v.plate_normalized=ps.plate_normalized
                       AND v.vehicle_type=ps.vehicle_type AND v.deleted_at IS NULL))
                  AND NOT EXISTS (SELECT 1 FROM parking_sessions other WHERE other.reservation_id=ps.reservation_id AND other.id<>ps.id)
                """,Integer.class,locked.holdId(),sessionId,locked.lotId(),locked.userId(),locked.reservationId(),locked.vehicleType().name(),
                locked.plate(),Timestamp.from(locked.token.issued()),Timestamp.from(locked.token.expires()));
        if(exact!=1)throw new ApiException(ErrorCode.VERSION_CONFLICT,"Phiên vào cổng chưa khớp xác nhận đặt chỗ.");
        int changed=jdbc.update("""
                UPDATE entry_qr_tokens SET used_at=?,used_session_id=?
                WHERE id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?
                """,Timestamp.from(now),sessionId,locked.token.id(),Timestamp.from(now));
        if(changed!=1)throw invalid();
    }

    private Object transactionResource(){
        Object resource=TransactionSynchronizationManager.getResource(jdbc.getDataSource());
        if(!TransactionSynchronizationManager.isActualTransactionActive()||resource==null)
            throw new IllegalStateException("Physical ENTRY requires an active database transaction");
        return resource;
    }
    private Reservation lockReservation(UUID id,UUID user,boolean issuing){
        var rows=jdbc.query("""
                SELECT r.id,r.lot_id,r.user_id,r.vehicle_type,r.status,r.arrival_at,r.hold_until,l.status AS lot_status
                FROM reservations r JOIN lots l ON l.id=r.lot_id WHERE r.id=? AND r.user_id=? FOR UPDATE OF r
                """,(rs,n)->new Reservation(rs.getObject("id",UUID.class),rs.getObject("lot_id",UUID.class),rs.getObject("user_id",UUID.class),
                VehicleType.valueOf(rs.getString("vehicle_type")),rs.getString("status"),instant(rs,"arrival_at"),instant(rs,"hold_until"),
                rs.getString("lot_status")),id,user);
        if(rows.size()!=1){if(issuing)throw new ApiException(ErrorCode.NOT_FOUND);throw invalid();}
        return rows.getFirst();
    }
    private Hold lockHold(UUID reservation){
        var rows=jdbc.query("""
                SELECT id,lot_id,vehicle_type,expires_at FROM capacity_holds WHERE reservation_id=? AND status='HELD' FOR UPDATE
                """,(rs,n)->new Hold(rs.getObject("id",UUID.class),rs.getObject("lot_id",UUID.class),
                VehicleType.valueOf(rs.getString("vehicle_type")),instant(rs,"expires_at")),reservation);
        return rows.size()==1?rows.getFirst():null;
    }
    private Token findToken(UUID lot,String hash,boolean lock){
        var rows=jdbc.query("""
                SELECT id AS token_id,reservation_id,lot_id AS token_lot,user_id AS token_user,vehicle_type AS token_type,
                       issued_at,expires_at AS token_expires,used_at,revoked_at FROM entry_qr_tokens WHERE lot_id=? AND token_hash=?
                """+(lock?" FOR UPDATE":""),(rs,n)->token(rs),lot,hash);
        if(rows.size()!=1)throw invalid();return rows.getFirst();
    }
    private static Token token(ResultSet rs)throws SQLException{
        return new Token(rs.getObject("token_id",UUID.class),rs.getObject("reservation_id",UUID.class),rs.getObject("token_lot",UUID.class),
                rs.getObject("token_user",UUID.class),VehicleType.valueOf(rs.getString("token_type")),instant(rs,"issued_at"),
                instant(rs,"token_expires"),instant(rs,"used_at"),instant(rs,"revoked_at"));
    }
    private static void checkToken(Token t,Reservation r,Hold h,Instant now){
        if(t.used()!=null||t.revoked()!=null||!t.reservation().equals(r.id())||!t.lot().equals(r.lot())||!t.user().equals(r.user())||t.type()!=r.type())throw invalid();
        if(!t.expires().isAfter(now))throw new ApiException(ErrorCode.QR_EXPIRED);
        if(t.issued().isAfter(now)||!live(r,h,now))throw invalid();
    }
    private static boolean live(Reservation r,Hold h,Instant now){
        return h!=null&&"ACTIVE".equals(r.lotStatus())&&"CONFIRMED".equals(r.status())&&!r.arrival().isAfter(now)&&
                r.until().isAfter(now)&&h.expires().isAfter(now)&&h.lot().equals(r.lot())&&h.type()==r.type();
    }
    private static String hash(String raw){
        if(raw==null||!raw.matches("SP-ENTRY-[A-Za-z0-9_-]{43}"))throw invalid();
        return TokenHasher.sha256Hex(raw);
    }
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private static Instant instant(ResultSet rs,String column)throws SQLException{Timestamp t=rs.getTimestamp(column);return t==null?null:t.toInstant();}
    private static Instant min(Instant a,Instant b){return a.isBefore(b)?a:b;}
    private static ApiException invalid(){return new ApiException(ErrorCode.QR_INVALID);}
}