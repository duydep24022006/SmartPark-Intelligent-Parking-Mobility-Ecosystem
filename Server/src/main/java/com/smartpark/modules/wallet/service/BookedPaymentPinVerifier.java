package com.smartpark.modules.wallet.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import java.nio.CharBuffer;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Objects;
import java.util.UUID;
import java.util.regex.Pattern;

/** Internal credential check/attempt accounting from SRS 3.6, not a payment
 * grant. Never registers a public endpoint or creates a PIN/enrollment.
 * A successful check is not reusable settlement authority; future settlement
 * must bind proof to the exact quote/intent in its own reviewed contract.
 * Incorrect-attempt accounting commits independently, so a later operation's
 * rollback cannot erase the failure or the durable in-app warning.
 */
public final class BookedPaymentPinVerifier {
    public enum Outcome { VERIFIED, INCORRECT, LOCKED, NOT_CONFIGURED, INVALID_FORMAT }
    public record Check(Outcome outcome,Instant lockedUntil){public boolean paymentAuthorized(){return false;}}
    private record PinState(String hash,int failures,Instant lockedUntil){}
    private static final Pattern BCRYPT=Pattern.compile("^\\$2[aby]\\$[0-9]{2}\\$[./A-Za-z0-9]{53}$");
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final BCryptPasswordEncoder bcrypt;
    private final Clock clock;
    public BookedPaymentPinVerifier(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,BCryptPasswordEncoder bcrypt,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);this.bcrypt=Objects.requireNonNull(bcrypt);this.clock=Objects.requireNonNull(clock);
        this.tx=new TransactionTemplate(Objects.requireNonNull(manager));tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }
    /** The caller owns and should wipe the supplied array; this service wipes
     * its own copy and never logs or returns raw PIN/hash. Only six ASCII digits
     * can be a meaningful PIN attempt. Invalid input format is not a guess. */
    public Check verifyOwn(char[] supplied){
        return verifyOwn(supplied,false);
    }

    /** Verify only inside the owning settlement transaction; the result is not a grant.
     * The caller must commit an incorrect attempt normally, and must never settle it. */
    public Check verifyOwnInWriteTransaction(char[] supplied){
        if(!TransactionSynchronizationManager.isActualTransactionActive()||TransactionSynchronizationManager.isCurrentTransactionReadOnly()
                ||!TransactionSynchronizationManager.hasResource(jdbc.getDataSource())
                ||!Objects.equals(TransactionSynchronizationManager.getCurrentTransactionIsolationLevel(),TransactionDefinition.ISOLATION_READ_COMMITTED))
            throw new IllegalStateException("PIN check requires exact owning READ_COMMITTED write transaction");
        return verifyOwn(supplied,true);
    }
    private Check verifyOwn(char[] supplied,boolean join){
        var actor=auth.requireGoUser();if(!actor.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        if(supplied==null||supplied.length!=6)return new Check(Outcome.INVALID_FORMAT,null);
        char[] pin=supplied.clone();
        try{
            for(char c:pin)if(c<'0'||c>'9')return new Check(Outcome.INVALID_FORMAT,null);
            if(join)return verifyLocked(actor.userId(),pin,false);
            // Suspended ambient transactions can own user or role rows. Never wait on them.
            boolean ambient=TransactionSynchronizationManager.isActualTransactionActive();
            return tx.execute(status->verifyLocked(actor.userId(),pin,ambient));
        }catch(DataAccessException failure){
            // JDBC may report PostgreSQL NOWAIT as UncategorizedSQLException. Only
            // explicit lock contention maps to a safe retry, not an incorrect PIN.
            for(Throwable cause=failure;cause!=null;cause=cause.getCause())
                if(cause instanceof SQLException sql&&"55P03".equals(sql.getSQLState()))
                    throw new ApiException(ErrorCode.VERSION_CONFLICT,"Busy payment credential; retry without changing the attempt count");
            throw failure;
        }finally{Arrays.fill(pin,'\0');}
    }
    private Check verifyLocked(UUID user,char[] pin,boolean noWait){
        var rows=jdbc.query("""
                SELECT pay_pin_hash,pay_pin_failed_count,pay_pin_locked_until FROM users WHERE id=? AND status='ACTIVE' FOR UPDATE
                """+(noWait?" NOWAIT":""),(rs,n)->{Timestamp until=rs.getTimestamp("pay_pin_locked_until");return new PinState(rs.getString("pay_pin_hash"),rs.getInt("pay_pin_failed_count"),until==null?null:until.toInstant());},user);
        if(rows.size()!=1||jdbc.queryForList("SELECT id FROM user_roles WHERE user_id=? AND role='DRIVER' AND status='ACTIVE' AND lot_id IS NULL FOR SHARE NOWAIT",UUID.class,user).size()!=1)
            throw new ApiException(ErrorCode.FORBIDDEN);
        PinState state=rows.getFirst();Instant now=clock.instant().truncatedTo(ChronoUnit.MICROS);
        if(state.lockedUntil()!=null&&now.isBefore(state.lockedUntil()))return new Check(Outcome.LOCKED,state.lockedUntil());
        if(state.hash()==null||!BCRYPT.matcher(state.hash()).matches())return new Check(Outcome.NOT_CONFIGURED,null);
        // A corrupt/unsupported stored hash cannot be treated as valid. The
        // production enrollment/hash contract is not implemented by this check.
        boolean matches;
        try{matches=bcrypt.matches(CharBuffer.wrap(pin),state.hash());}catch(IllegalArgumentException ex){return new Check(Outcome.NOT_CONFIGURED,null);}
        if(matches){jdbc.update("UPDATE users SET pay_pin_failed_count=0,pay_pin_locked_until=NULL WHERE id=?",user);return new Check(Outcome.VERIFIED,null);}
        int prior=state.lockedUntil()!=null?0:state.failures();int next=prior>=4?5:prior+1;
        if(next==5){
            Instant until=now.plusSeconds(30*60);
            jdbc.update("UPDATE users SET pay_pin_failed_count=5,pay_pin_locked_until=? WHERE id=?",Timestamp.from(until),user);
            // One durable warning per new lock episode; no external sending.
            jdbc.update("""
                    INSERT INTO notifications(user_id,type,body,dedup_key,created_at)
                    VALUES(?,'PAYMENT_PIN_LOCKED','Ma thanh toan bi khoa 30 phut do nhap sai 5 lan. Neu khong phai ban, hay lien he ho tro.',?,?)
                    """,user,"PAY_PIN_LOCK:"+user+":"+until.toEpochMilli(),Timestamp.from(now));
            return new Check(Outcome.LOCKED,until);
        }
        jdbc.update("UPDATE users SET pay_pin_failed_count=?,pay_pin_locked_until=NULL WHERE id=?",next,user);
        return new Check(Outcome.INCORRECT,null);
    }
}