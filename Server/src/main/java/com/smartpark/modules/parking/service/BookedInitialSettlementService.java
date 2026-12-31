package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.modules.wallet.service.BookedPaymentPinVerifier;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Arrays;
import java.util.Objects;
import java.util.UUID;

/** Internal unregistered service. No gate or exit authority. Do not activate while
 * benefit writers lack narrow common locking and late exit is not implemented.
 * The top-level transaction owns both PIN verification and settlement. A failed
 * PIN is a normal nonpayment outcome; its bookkeeping commits independently of
 * any later request. A successful PIN is never emitted as a transferable grant.
 */
public final class BookedInitialSettlementService {
    public enum Kind { WALLET_PIN, NO_CHARGE }
    public record Receipt(UUID id,UUID sessionId,UUID quoteId,UUID paymentId,Kind kind,long amountVnd,
                          Instant settledAt,Instant paidThroughAt,Integer graceMinutes,Instant graceUntil,String zeroReason){}
    public record Result(Receipt receipt,BookedPaymentPinVerifier.Outcome rejectedPin){
        public boolean settled(){return receipt!=null;}
    }
    private record Balance(UUID id,long main,long bonus){}
    private record Prior(Receipt receipt,String hash){}
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transaction;
    private final TenantAuthorizationService auth;
    private final BookedCompletePriceClaimService claims;
    private final BookedPaymentPinVerifier pins;
    private final Clock clock;

    public BookedInitialSettlementService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,
            BookedCompletePriceClaimService claims,BookedPaymentPinVerifier pins,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.auth=Objects.requireNonNull(auth);this.claims=Objects.requireNonNull(claims);
        this.pins=Objects.requireNonNull(pins);this.clock=Objects.requireNonNull(clock);
        this.transaction=new TransactionTemplate(Objects.requireNonNull(manager));
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRED);
    }
    public Result settleWalletPin(UUID session,UUID quote,UUID key,char[] suppliedPin){
        char[] pin=suppliedPin==null?null:suppliedPin.clone();
        try{return settle(session,quote,key,Kind.WALLET_PIN,pin);}finally{if(pin!=null)Arrays.fill(pin,'\0');}
    }
    public Result finalizeNoCharge(UUID session,UUID quote,UUID key){return settle(session,quote,key,Kind.NO_CHARGE,null);}

    private Result settle(UUID session,UUID quote,UUID key,Kind kind,char[] pin){
        if(TransactionSynchronizationManager.isActualTransactionActive()||TransactionSynchronizationManager.hasResource(jdbc.getDataSource()))
            throw new IllegalStateException("Initial settlement must own the top-level transaction");
        var actor=auth.requireGoUser();if(!actor.hasPlatformRole(RoleName.DRIVER))throw new ApiException(ErrorCode.FORBIDDEN);
        if(session==null||quote==null||key==null)throw new ApiException(ErrorCode.VALIDATION_ERROR);
        UUID user=actor.userId();
        // PIN excluded: replay retrieves an already committed receipt, not a new authorization.
        String hash=TokenHasher.sha256Hex("BOOKED_INITIAL_V1|"+user+"|"+session+"|"+quote+"|"+key+"|"+kind);
        try{return transaction.execute(status->settleLocked(user,session,quote,key,kind,pin,hash));}
        catch(org.springframework.dao.DataAccessException ex){
            if(BookedCompletePriceClaimService.isContention(ex))throw conflict("Busy settlement; retry the same intent");
            throw ex;
        }
    }
    private Result settleLocked(UUID user,UUID session,UUID quote,UUID key,Kind kind,char[] pin,String hash){
        // Match price claim order: session then actor. User row serializes keys across sessions.
        if(jdbc.queryForList("SELECT id FROM parking_sessions WHERE id=? AND user_id=? FOR UPDATE NOWAIT",UUID.class,session,user).size()!=1)
            throw new ApiException(ErrorCode.NOT_FOUND);
        if(jdbc.queryForList("SELECT id FROM users WHERE id=? AND status='ACTIVE' FOR UPDATE NOWAIT",UUID.class,user).size()!=1||
                jdbc.queryForList("SELECT id FROM user_roles WHERE user_id=? AND role='DRIVER' AND status='ACTIVE' AND lot_id IS NULL FOR SHARE NOWAIT",UUID.class,user).size()!=1)
            throw new ApiException(ErrorCode.FORBIDDEN);
        var replay=jdbc.query("SELECT * FROM booked_initial_settlements WHERE actor_id=? AND claim_key=?",(rs,n)->new Prior(receipt(rs),rs.getString("request_hash")),user,key);
        if(!replay.isEmpty()){
            Prior prior=replay.getFirst();if(!hash.equals(prior.hash()))throw new ApiException(ErrorCode.IDEMPOTENCY_CONFLICT);
            return new Result(prior.receipt(),null);
        }
        var price=claims.assessGoWalletLocked(session,quote,key);
        long amount=price.payableAmountVnd();
        if(amount!=price.baseAmountVnd()||amount<0||amount>9007199254740991L||((amount==0)!=(kind==Kind.NO_CHARGE)))
            throw conflict("Settlement kind or exact price mismatch");
        if(kind==Kind.WALLET_PIN){
            var verified=pins.verifyOwnInWriteTransaction(pin);
            if(verified.outcome()!=BookedPaymentPinVerifier.Outcome.VERIFIED)return new Result(null,verified.outcome());
        }
        // Reassess both expiry and pinned snapshot after BCrypt, then mutate the claim.
        var claimed=claims.claimGoWallet(session,quote,key);
        if(!claimed.price().equals(price))throw conflict("Price changed during verification");
        Instant now=clock.instant().truncatedTo(ChronoUnit.MICROS);
        if(now.isBefore(price.issuedAt())||!now.isBefore(price.expiresAt()))throw conflict("Expired quote");
        UUID id=UUID.randomUUID(),payment=null;Instant graceUntil=null;String zeroReason=null;
        if(kind==Kind.WALLET_PIN){
            payment=UUID.randomUUID();graceUntil=now.plusSeconds(Math.multiplyExact((long)price.graceMinutes(),60L));
            Balance wallet=jdbc.queryForObject("SELECT id,main_balance,bonus_balance FROM wallets WHERE user_id=? FOR UPDATE NOWAIT",
                    (rs,n)->new Balance(rs.getObject(1,UUID.class),rs.getLong(2),rs.getLong(3)),user);
            long fromBonus=Math.min(wallet.bonus(),amount),fromMain=amount-fromBonus;
            if(wallet.main()<fromMain)throw new ApiException(ErrorCode.INSUFFICIENT_FUNDS);
            long main=wallet.main()-fromMain,bonus=wallet.bonus()-fromBonus;
            jdbc.update("""
                    INSERT INTO payments(id,lot_id,user_id,session_id,purpose,amount,provider,auth_method,status,idempotency_key,paid_at,created_at)
                    VALUES(?,?,?,?,'PARKING_FEE',?,'WALLET','PIN','PAID',?,?,?)
                    """,payment,price.lotId(),user,session,amount,"booked-initial:"+id,Timestamp.from(now),Timestamp.from(now));
            jdbc.update("UPDATE wallets SET main_balance=?,bonus_balance=? WHERE id=?",main,bonus,wallet.id());
            if(fromBonus>0)ledger(wallet.id(),payment,"BONUS",fromBonus,bonus,id,now);
            if(fromMain>0)ledger(wallet.id(),payment,"MAIN",fromMain,main,id,now);
        }else{
            long block=jdbc.queryForObject("SELECT block_price_vnd FROM booked_base_quotes WHERE id=?",Long.class,quote);
            zeroReason=block==0?"CONFIGURED_ZERO":"ACCRUED_ZERO";
        }
        jdbc.update("""
                INSERT INTO booked_initial_settlements(id,session_id,quote_id,lot_id,actor_id,claim_key,request_hash,tariff_id,tariff_version,
                    policy_version,amount_vnd,settlement_kind,payment_id,settled_at,paid_through_at,grace_minutes,grace_until,zero_reason)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,id,session,quote,price.lotId(),user,key,hash,price.tariffId(),price.tariffVersion(),price.policyVersion(),amount,kind.name(),payment,
                Timestamp.from(now),Timestamp.from(price.issuedAt()),price.graceMinutes(),stamp(graceUntil),zeroReason);
        if(jdbc.update("""
                UPDATE parking_sessions SET pricing_status='FINALIZED',pricing_finalized_at=?,base_fee=?,total_fee=?,
                    status=CASE WHEN ? THEN 'PAID' ELSE status END,paid_at=?
                WHERE id=? AND pricing_status='PENDING_CALCULATION' AND paid_at IS NULL AND exit_at IS NULL
                """,Timestamp.from(now),amount,amount,kind==Kind.WALLET_PIN,kind==Kind.WALLET_PIN?Timestamp.from(now):null,session)!=1)
            throw conflict("Session price no longer pending");
        jdbc.update("""
                INSERT INTO idempotency_records(scope,operation,idempotency_key,request_hash,status,result_ref,response_status,expires_at)
                VALUES(?,'BOOKED_INITIAL_SETTLEMENT',?,?,'COMPLETED',?,200,?)
                """,user.toString(),key.toString(),hash,id.toString(),Timestamp.from(now.plusSeconds(86400)));
        jdbc.update("""
                INSERT INTO audit_logs(actor_id,lot_id,action,entity_type,entity_id,after_data,request_id,created_at)
                VALUES(?,?,?,'PARKING_SESSION',?,jsonb_build_object('receiptId',?::text,'amountVnd',?::bigint,'kind',?::text),?,?)
                """,user,price.lotId(),kind==Kind.WALLET_PIN?"BOOKED_WALLET_PAID":"BOOKED_NO_CHARGE_FINALIZED",session,id.toString(),amount,kind.name(),key,Timestamp.from(now));
        if(kind==Kind.WALLET_PIN)jdbc.update("""
                INSERT INTO outbox_events(event_key,event_type,payload,created_at)
                VALUES(?,'BOOKED_WALLET_PAID',jsonb_build_object('sessionId',?::text,'receiptId',?::text,'paymentId',?::text,'amountVnd',?::bigint),?)
                """,id,session.toString(),id.toString(),payment.toString(),amount,Timestamp.from(now));
        return new Result(new Receipt(id,session,quote,payment,kind,amount,now,price.issuedAt(),price.graceMinutes(),graceUntil,zeroReason),null);
    }
    private void ledger(UUID wallet,UUID payment,String type,long debit,long after,UUID receipt,Instant now){
        jdbc.update("""
                INSERT INTO wallet_transactions(wallet_id,payment_id,balance_type,type,delta,balance_after,entry_key,created_at)
                VALUES(?,?,?,'PARKING_FEE',?,?,?,?)
                """,wallet,payment,type,-debit,after,"booked:"+receipt+":"+type,Timestamp.from(now));
    }
    private static Timestamp stamp(Instant i){return i==null?null:Timestamp.from(i);}
    private static Instant readTime(ResultSet rs,String field)throws SQLException{Timestamp t=rs.getTimestamp(field);return t==null?null:t.toInstant();}
    private static Receipt receipt(ResultSet rs)throws SQLException{return new Receipt(rs.getObject("id",UUID.class),rs.getObject("session_id",UUID.class),
            rs.getObject("quote_id",UUID.class),rs.getObject("payment_id",UUID.class),Kind.valueOf(rs.getString("settlement_kind")),rs.getLong("amount_vnd"),
            readTime(rs,"settled_at"),readTime(rs,"paid_through_at"),rs.getInt("grace_minutes"),readTime(rs,"grace_until"),rs.getString("zero_reason"));}
    private static ApiException conflict(String reason){return new ApiException(ErrorCode.VERSION_CONFLICT,reason);}
}