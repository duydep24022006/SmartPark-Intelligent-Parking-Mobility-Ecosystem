package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository;
import com.smartpark.modules.identity.service.GoStrictEmailOtpPolicy;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;
import java.util.UUID;

/** Internal ordinary entry identity, never a vehicle ownership, payment or passage credential. */
public final class WalkInEntryQrService {
    private static final String PREFIX="SP-WALK-IN-ENTRY-";
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService auth;
    private final GoStrictEmailOtpPolicy strict;
    private final GoEmailOtpRepository goOtp;
    private final Clock clock;
    private final TransactionTemplate tx;

    public WalkInEntryQrService(JdbcTemplate jdbc, PlatformTransactionManager manager,
            TenantAuthorizationService auth,GoStrictEmailOtpPolicy strict,GoEmailOtpRepository goOtp,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);
        this.strict=Objects.requireNonNull(strict);this.goOtp=Objects.requireNonNull(goOtp);
        this.clock=Objects.requireNonNull(clock);tx=new TransactionTemplate(Objects.requireNonNull(manager));
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }
    public record Issued(String qrToken,UUID lotId,Instant issuedAt,Instant expiresAt){
        @Override public String toString(){return "Issued[lotId="+lotId+", expiresAt="+expiresAt+"]";}
    }
    public record Verified(UUID lotId,Instant expiresAt){}
    private record Token(UUID id,UUID user,UUID session,Instant issued,Instant expires,Instant used,Instant revoked){}
    static final class LockedIdentity {
        private final Object resource;
        private final UUID lot;
        private final Token token;
        private LockedIdentity(Object resource,UUID lot,Token token){this.resource=resource;this.lot=lot;this.token=token;}
        UUID userId(){return token.user();}
    }

    public Issued issue(UUID lot){
        var principal=auth.requireGoUser();
        if(!principal.hasPlatformRole(RoleName.DRIVER)||lot==null)throw invalid();
        return isolated(()->{
            Instant now=now();
            // Serialize refresh/issuance on the user, not the raw token.
            Instant sessionExpiry=lockDriver(principal.userId(),principal.authSessionId(),now,true);
            requireLot(lot);
            // Existing user lock serializes rate checks across instances and sessions.
            if(jdbc.queryForObject("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND issued_at>?",Long.class,
                    principal.userId(),Timestamp.from(now.minusSeconds(60)))>=10)throw new ApiException(ErrorCode.RATE_LIMITED);
            Instant expires=now.plusSeconds(60);
            if(sessionExpiry.isBefore(expires))expires=sessionExpiry;
            if(!expires.isAfter(now))throw invalid();
            jdbc.update("UPDATE walk_in_entry_qr_tokens SET revoked_at=? WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL",
                    Timestamp.from(now),principal.userId());
            String raw=PREFIX+TokenHasher.generateOpaqueToken();
            jdbc.update("""
                    INSERT INTO walk_in_entry_qr_tokens(user_id,lot_id,auth_session_id,token_hash,issued_at,expires_at)
                    VALUES(?,?,?,?,?,?)
                    """,principal.userId(),lot,principal.authSessionId(),hash(raw),Timestamp.from(now),Timestamp.from(expires));
            return new Issued(raw,lot,now,expires);
        });
    }

    /** No mutation, account identifier, plate, or authorization to pass the gate. */
    public Verified verify(UUID lot,String raw){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return isolated(()->{
            // Revalidate live operator; scanner holds no credential or payment authority.
            if(jdbc.queryForList("""
                    SELECT r.id FROM user_roles r JOIN users u ON u.id=r.user_id
                    WHERE r.user_id=? AND r.lot_id=? AND r.status='ACTIVE' AND u.status='ACTIVE'
                    AND r.role IN ('OWNER','MANAGER','GUARD') FOR SHARE OF r,u NOWAIT
                    """,UUID.class,actor.userId(),lot).isEmpty())throw new ApiException(ErrorCode.FORBIDDEN);
            LockedIdentity proof=lockForAdmission(lot,hash(raw));
            return new Verified(lot,proof.token.expires());
        });
    }

    LockedIdentity lockForAdmission(UUID lot,String hash){
        Object resource=resource();
        requireLot(lot);
        var list=jdbc.query("""
                SELECT id,user_id,auth_session_id,issued_at,expires_at,used_at,revoked_at
                FROM walk_in_entry_qr_tokens WHERE lot_id=? AND token_hash=?
                """,(rs,n)->new Token(rs.getObject("id",UUID.class),rs.getObject("user_id",UUID.class),
                    rs.getObject("auth_session_id",UUID.class),rs.getTimestamp("issued_at").toInstant(),
                    rs.getTimestamp("expires_at").toInstant(),instant(rs.getTimestamp("used_at")),instant(rs.getTimestamp("revoked_at"))),lot,hash);
        if(list.size()!=1)throw invalid();
        Token token=list.getFirst();
        Instant now=now();
        check(token,now);
        lockDriver(token.user(),token.session(),now,false);
        // Recheck after acquiring driver/session locks; refresh or another admission may have changed it.
        if(jdbc.queryForList("""
                SELECT id FROM walk_in_entry_qr_tokens WHERE id=? AND used_at IS NULL AND revoked_at IS NULL
                AND issued_at<=? AND expires_at>? FOR UPDATE NOWAIT
                """,UUID.class,token.id(),Timestamp.from(now),Timestamp.from(now)).size()!=1)throw invalid();
        return new LockedIdentity(resource,lot,token);
    }
    void consume(LockedIdentity proof,UUID session){
        if(proof.resource!=resource())throw new IllegalStateException("QR proof transaction mismatch");
        Instant now=now();
        check(proof.token,now);
        lockDriver(proof.token.user(),proof.token.session(),now,false);
        if(jdbc.update("""
                UPDATE walk_in_entry_qr_tokens SET used_at=?,used_session_id=?
                WHERE id=? AND used_at IS NULL AND revoked_at IS NULL AND expires_at>?
                AND EXISTS(SELECT 1 FROM parking_sessions WHERE id=? AND lot_id=? AND user_id=?
                     AND walk_in_pricing AND reservation_id IS NULL AND status='ACTIVE' AND vehicle_id IS NULL)
                """,Timestamp.from(now),session,proof.token.id(),Timestamp.from(now),session,proof.lot,proof.token.user())!=1)throw invalid();
    }
    private Instant lockDriver(UUID user,UUID session,Instant now,boolean issue){
        if(user==null||session==null)throw invalid();
        var emails=jdbc.queryForList("""
                SELECT email FROM users WHERE id=? AND status='ACTIVE' AND NOT must_change_password
                     AND (locked_until IS NULL OR locked_until<=?)
                """+(issue?" FOR NO KEY UPDATE NOWAIT":" FOR SHARE NOWAIT"),String.class,user,Timestamp.from(now));
        if(emails.size()!=1||emails.getFirst()==null)throw invalid();
        if(jdbc.queryForList("""
                SELECT id FROM user_roles WHERE user_id=? AND lot_id IS NULL AND role='DRIVER'
                AND status='ACTIVE' FOR SHARE NOWAIT
                """,UUID.class,user).size()!=1)throw invalid();
        if(jdbc.queryForList("""
                SELECT id FROM otp_codes WHERE user_id=? AND destination=lower(?) AND purpose='EMAIL_VERIFIED'
                AND used_at IS NOT NULL FOR SHARE NOWAIT
                """,UUID.class,user,emails.getFirst().trim()).isEmpty())throw invalid();
        var rows=jdbc.query("""
                SELECT expires_at,go_password_email_verified FROM auth_sessions
                WHERE id=? AND user_id=? AND portal='GO' AND revoked_at IS NULL AND rotated_at IS NULL
                   AND expires_at>? FOR SHARE NOWAIT
                """,(rs,n)->new Session(rs.getTimestamp("expires_at").toInstant(),rs.getBoolean("go_password_email_verified")),
                session,user,Timestamp.from(now));
        if(rows.size()!=1||(strict.required()&&(!rows.getFirst().factor()||!goOtp.strictDriverEligible(user,now,false))))throw invalid();
        return rows.getFirst().expires();
    }
    private record Session(Instant expires,boolean factor){}
    private void requireLot(UUID lot){
        if(lot==null||jdbc.queryForList("SELECT id FROM lots WHERE id=? AND status='ACTIVE' FOR SHARE NOWAIT",UUID.class,lot).size()!=1)
            throw invalid();
        if(jdbc.queryForList("SELECT capability FROM lot_capabilities WHERE lot_id=? AND capability='QR_SCAN' AND enabled FOR SHARE NOWAIT",String.class,lot).size()!=1)
            throw invalid();
    }
    static String hash(String raw){
        if(raw==null||!raw.matches("SP-WALK-IN-ENTRY-[A-Za-z0-9_-]{43}"))throw invalid();
        return TokenHasher.sha256Hex(raw);
    }
    private Object resource(){
        Object resource=TransactionSynchronizationManager.getResource(jdbc.getDataSource());
        if(!TransactionSynchronizationManager.isActualTransactionActive()||resource==null)
            throw new IllegalStateException("QR requires admission transaction");
        return resource;
    }
    private <T> T isolated(java.util.function.Supplier<T> operation){
        if(TransactionSynchronizationManager.isActualTransactionActive())throw new IllegalStateException("QR owns its transaction");
        try{return tx.execute(status->operation.get());}
        catch(DataAccessException ex){
            if(BookedCompletePriceClaimService.isContention(ex))throw new ApiException(ErrorCode.VERSION_CONFLICT,"QR authority busy; retry");
            throw ex;
        }
    }
    private void check(Token token,Instant now){
        if(token.used()!=null||token.revoked()!=null||now.isBefore(token.issued()))throw invalid();
        if(!token.expires().isAfter(now))throw new ApiException(ErrorCode.QR_EXPIRED);
    }
    private Instant now(){return clock.instant().truncatedTo(ChronoUnit.MICROS);}
    private static Instant instant(Timestamp value){return value==null?null:value.toInstant();}
    private static ApiException invalid(){return new ApiException(ErrorCode.QR_INVALID);}
}
