package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.TariffNumericLimits;
import com.smartpark.modules.wallet.service.BookedPaymentPinVerifier;
import com.smartpark.common.security.TokenHasher;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.TransactionDefinition;
import static com.smartpark.modules.wallet.service.BookedPaymentPinVerifier.Outcome.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

class BookedSettlementPrerequisitesIntegrationTest {
    static EmbeddedPostgres pg;
    static DataSource ds;
    static JdbcTemplate jdbc;
    static final Instant QUOTE=Instant.parse("2026-12-30T02:00:00Z"), ENTRY=QUOTE.minusSeconds(3600);
    UUID lot,other,driver,guard,foreign,vehicle,reservation,gate,tariff,session,wallet;
    BookedLateDifferentialPreviewService latePreview; BookedInitialSettlementService settlements; BookedCompletePriceClaimService claims; BookedPaymentPinVerifier pins; BCryptPasswordEncoder bcrypt;
    BookedBaseQuoteService service; TransactionTemplate tx; AtomicReference<Instant> time;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();ds=pg.getPostgresDatabase();
        Flyway.configure().dataSource(ds).load().migrate();jdbc=new JdbcTemplate(ds);}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    @BeforeEach void seed(){
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();guard=UUID.randomUUID();foreign=UUID.randomUUID();vehicle=UUID.randomUUID();
        reservation=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();session=UUID.randomUUID();wallet=UUID.randomUUID();
        for(UUID id:List.of(driver,guard,foreign))jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic fee actor','synthetic')",id,id+"@example.invalid","F-"+id.toString().substring(0,12));
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"Fee "+lot,lot.toString(),other,"Fee "+other,other.toString());
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100000)",wallet,driver);
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,NULL,'DRIVER'),(?,NULL,'DRIVER'),(?,? ,'OWNER')",driver,foreign,guard,lot);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'WALLET_PAYMENT',true)",lot);
        jdbc.update("UPDATE lots SET booked_pricing_policy='PLAIN_TARIFF_ONLY',booked_pricing_policy_version=1,booked_pricing_policy_actor=?,booked_pricing_policy_at=? WHERE id=?",guard,Timestamp.from(QUOTE.minusSeconds(60)),lot);
        String plate="F"+vehicle.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,plate);
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CHECKED_IN','CAR')",reservation,lot,driver,vehicle,Timestamp.from(ENTRY),Timestamp.from(ENTRY.plusSeconds(120)));
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",tariff,lot,Timestamp.from(ENTRY.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",tariff);
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,
                    status,entry_at,vehicle_type,pricing_status,pricing_tariff_version)
                VALUES(?,?,?,?,?,?,?,'ACTIVE',?,'CAR','PENDING_CALCULATION',1)
                """,session,lot,driver,plate,gate,tariff,reservation,Timestamp.from(ENTRY));
        jdbc.update("INSERT INTO capacity_holds(lot_id,vehicle_type,reservation_id,status,expires_at,consumed_at) VALUES(?,'CAR',?,'CONSUMED',?,?)",lot,reservation,Timestamp.from(ENTRY.plusSeconds(120)),Timestamp.from(ENTRY));
        jdbc.update("INSERT INTO entry_qr_tokens(user_id,lot_id,reservation_id,vehicle_type,token_hash,issued_at,expires_at,used_at,used_session_id) VALUES(?,?,?,'CAR',?,?,?,?,?)",driver,lot,reservation,TokenHasher.sha256Hex(UUID.randomUUID().toString()),Timestamp.from(ENTRY.minusSeconds(10)),Timestamp.from(ENTRY.plusSeconds(50)),Timestamp.from(ENTRY),session);
        var catalog=new ParkingTariffCatalog(jdbc);
        time=new AtomicReference<>(QUOTE);Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return time.get();}};
        var manager=new JdbcTransactionManager(ds);tx=new TransactionTemplate(manager);tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);var auth=new TenantAuthorizationService();
        var preview=new BookedFeePreviewService(jdbc,manager,auth,catalog,new ParkingTariffQuoteService(catalog),clock);
        service=new BookedBaseQuoteService(jdbc,manager,auth,preview,clock);
        var eligible=new BookedPayableQuoteEligibilityService(jdbc,manager,auth,preview,clock);
        claims=new BookedCompletePriceClaimService(jdbc,auth,eligible,service);
        bcrypt=new BCryptPasswordEncoder(10);pins=new BookedPaymentPinVerifier(jdbc,manager,auth,bcrypt,clock);
        settlements=new BookedInitialSettlementService(jdbc,manager,auth,claims,pins,clock);
        latePreview=new BookedLateDifferentialPreviewService(jdbc,manager,auth,catalog,new ParkingTariffQuoteService(catalog),clock);
        principal(driver,RoleName.DRIVER,null);
    }
    void principal(UUID user,RoleName role,UUID scope){
        var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,ErrorCode code){
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));
    }
    void untouched(){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND pricing_status='PENDING_CALCULATION' AND total_fee=0 AND paid_at IS NULL AND pricing_finalized_at IS NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(100000L);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();
    }
    BookedBaseQuoteService.BaseQuote issue(){return service.issueForGo(session,UUID.randomUUID());}
    void unclaimed(UUID q){assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE id=? AND claim_key IS NULL",q)).isEqualTo(1);untouched();}
    @Test void completeClaimJoinsTransactionRollsBackRevalidatesAndNeverPays(){
        var q=issue();UUID key=UUID.randomUUID();
        assertThatThrownBy(()->claims.claimGoWallet(session,q.id(),key)).isInstanceOf(IllegalStateException.class);
        tx.executeWithoutResult(s->{var claim=claims.claimGoWallet(session,q.id(),key);assertThat(claim.price().payableAmountVnd()).isEqualTo(2468);assertThat(claim.paymentAuthorized()).isFalse();s.setRollbackOnly();});unclaimed(q.id());
        var claimed=tx.execute(s->claims.claimGoWallet(session,q.id(),key));assertThat(claimed.price().quoteId()).isEqualTo(q.id());assertThat(claimed.price().graceMinutes()).isEqualTo(10);assertThat(claimed.paymentAuthorized()).isFalse();
        var replay=tx.execute(s->claims.claimGoWallet(session,q.id(),key));assertThat(replay).isEqualTo(claimed);
        reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE id=? AND claim_key=?",q.id(),key)).isEqualTo(1);untouched();
    }
    @Test void actualScopeProvenanceLiveRoleAndExpiryFailClosed(){
        var q=issue();principal(foreign,RoleName.DRIVER,null);reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.NOT_FOUND);
        principal(guard,RoleName.GUARD,lot);reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.FORBIDDEN);
        principal(driver,RoleName.DRIVER,null);jdbc.update("UPDATE capacity_holds SET status='RELEASED' WHERE reservation_id=?",reservation);
        reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(q.id());
        jdbc.update("UPDATE capacity_holds SET status='CONSUMED' WHERE reservation_id=?",reservation);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=?",driver);reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.FORBIDDEN);unclaimed(q.id());
        jdbc.update("UPDATE user_roles SET status='ACTIVE' WHERE user_id=?",driver);time.set(q.expiresAt());reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(q.id());
    }
    @Test void committedBenefitAndConcurrentWriterConflictNeverClaim()throws Exception{
        var q=issue();UUID promo=UUID.randomUUID();
        try(var writer=ds.getConnection()){
            writer.setAutoCommit(false);
            try(var s=writer.prepareStatement("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Demo',?,'FIXED_VND',500,?,?)")){
                s.setObject(1,promo);s.setObject(2,lot);s.setString(3,promo.toString());s.setTimestamp(4,Timestamp.from(ENTRY));s.setTimestamp(5,Timestamp.from(QUOTE.plusSeconds(3600)));s.executeUpdate();
            }
            long before=System.nanoTime();reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
            long millis=TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-before);assertThat(millis).isLessThan(5000);System.out.println("NOWAIT benefit contention fail-closed in "+millis+"ms");unclaimed(q.id());writer.commit();
        }
        reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(q.id());
    }
    @Test void claimHoldsBenefitInputLockAndSameKeyCannotBypassNewBenefit()throws Exception{
        var q=issue();UUID key=UUID.randomUUID();
        tx.executeWithoutResult(s->{claims.claimGoWallet(session,q.id(),key);try(var writer=ds.getConnection()){
            writer.setAutoCommit(false);try(var command=writer.createStatement()){
                assertThatThrownBy(()->command.execute("LOCK TABLE promotions IN ROW EXCLUSIVE MODE NOWAIT")).isInstanceOfSatisfying(java.sql.SQLException.class,e->assertThat(e.getSQLState()).isEqualTo("55P03"));
            }finally{writer.rollback();}
        }catch(java.sql.SQLException e){throw new IllegalStateException(e);}});
        UUID promo=UUID.randomUUID();jdbc.update("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Demo',?,'FIXED_VND',500,?,?)",promo,lot,promo.toString(),Timestamp.from(ENTRY),Timestamp.from(QUOTE.plusSeconds(3600)));
        reject(()->tx.execute(s->claims.claimGoWallet(session,q.id(),key)),ErrorCode.VERSION_CONFLICT);untouched();
    }
    @Test void concurrentCompleteClaimsOneWinnerAndZeroIsNonpayable()throws Exception{
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);var q=issue();var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        Callable<Boolean> run=()->{principal(driver,RoleName.DRIVER,null);try{start.await();var result=tx.execute(s->claims.claimGoWallet(session,q.id(),UUID.randomUUID()));assertThat(result.price().payableAmountVnd()).isZero();assertThat(result.paymentAuthorized()).isFalse();return true;}
            catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.VERSION_CONFLICT);return false;}finally{clear();}};
        try{var a=pool.submit(run);var b=pool.submit(run);start.countDown();assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);}finally{pool.shutdownNow();}untouched();
    }
    void configurePin(){jdbc.update("UPDATE users SET pay_pin_hash=? WHERE id=?",bcrypt.encode("528419"),driver);}
    int failures(){return count("SELECT pay_pin_failed_count FROM users WHERE id=?",driver);}
    int warnings(){return count("SELECT count(*) FROM notifications WHERE user_id=? AND type='PAYMENT_PIN_LOCKED'",driver);}
    @Test void pinExactBcryptConsecutiveLockWarningAndBoundaryNoAuthority(){
        assertThat(pins.verifyOwn("528419".toCharArray()).outcome()).isEqualTo(NOT_CONFIGURED);configurePin();
        assertThat(pins.verifyOwn("12345".toCharArray()).outcome()).isEqualTo(INVALID_FORMAT);assertThat(failures()).isZero();
        for(int i=0;i<4;i++)assertThat(pins.verifyOwn("111111".toCharArray()).outcome()).isEqualTo(INCORRECT);
        var locked=pins.verifyOwn("111111".toCharArray());assertThat(locked.outcome()).isEqualTo(LOCKED);assertThat(locked.lockedUntil()).isEqualTo(QUOTE.plusSeconds(1800));assertThat(failures()).isEqualTo(5);assertThat(warnings()).isEqualTo(1);
        time.set(locked.lockedUntil().minusNanos(1000));assertThat(pins.verifyOwn("528419".toCharArray()).outcome()).isEqualTo(LOCKED);assertThat(warnings()).isEqualTo(1);
        time.set(locked.lockedUntil());assertThat(pins.verifyOwn("111111".toCharArray()).outcome()).isEqualTo(INCORRECT);assertThat(failures()).isEqualTo(1);
        var correct=pins.verifyOwn("528419".toCharArray());assertThat(correct.outcome()).isEqualTo(VERIFIED);assertThat(correct.paymentAuthorized()).isFalse();assertThat(failures()).isZero();assertThat(warnings()).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT body FROM notifications WHERE user_id=?",String.class,driver)).doesNotContain("528419","111111");untouched();
    }
    @Test void pinConcurrentFailuresOneWarningAndOuterRollbackCannotEraseAttempts()throws Exception{
        configurePin();tx.executeWithoutResult(s->{assertThat(pins.verifyOwn("111111".toCharArray()).outcome()).isEqualTo(INCORRECT);s.setRollbackOnly();});assertThat(failures()).isEqualTo(1);
        var pool=Executors.newFixedThreadPool(5);var start=new CountDownLatch(1);var tasks=new ArrayList<Future<BookedPaymentPinVerifier.Outcome>>();
        try{for(int i=0;i<5;i++)tasks.add(pool.submit(()->{principal(driver,RoleName.DRIVER,null);try{start.await();return pins.verifyOwn("111111".toCharArray()).outcome();}finally{clear();}}));start.countDown();var outcomes=new ArrayList<BookedPaymentPinVerifier.Outcome>();for(var task:tasks)outcomes.add(task.get(10,TimeUnit.SECONDS));assertThat(outcomes).containsExactlyInAnyOrder(INCORRECT,INCORRECT,INCORRECT,LOCKED,LOCKED);}finally{pool.shutdownNow();}
        assertThat(failures()).isEqualTo(5);assertThat(warnings()).isEqualTo(1);untouched();
    }
    @Test void pinNotificationFailureRollsBackLockAndWrongPortalCannotCheck(){
        configurePin();principal(guard,RoleName.GUARD,lot);reject(()->pins.verifyOwn("528419".toCharArray()),ErrorCode.FORBIDDEN);
        principal(driver,RoleName.DRIVER,null);for(int i=0;i<4;i++)pins.verifyOwn("111111".toCharArray());
        jdbc.update("INSERT INTO notifications(user_id,type,body,dedup_key) VALUES(?,'PAYMENT_PIN_LOCKED','Synthetic duplicate',?)",driver,"PAY_PIN_LOCK:"+driver+":"+QUOTE.plusSeconds(1800).toEpochMilli());
        assertThatThrownBy(()->pins.verifyOwn("111111".toCharArray())).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(failures()).isEqualTo(4);assertThat(count("SELECT count(*) FROM users WHERE id=? AND pay_pin_locked_until IS NULL",driver)).isEqualTo(1);assertThat(warnings()).isEqualTo(1);untouched();
    }
    @Test void supersededQuoteAndChangedPolicyOrGraceRequireFreshQuote(){
        var first=issue();var second=issue();reject(()->tx.execute(s->claims.claimGoWallet(session,first.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(first.id());
        jdbc.update("UPDATE lots SET exit_grace_minutes=20 WHERE id=?",lot);reject(()->tx.execute(s->claims.claimGoWallet(session,second.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(second.id());
        var third=issue();jdbc.update("UPDATE lots SET booked_pricing_policy='UNKNOWN',booked_pricing_policy_version=2,booked_pricing_policy_at=? WHERE id=?",Timestamp.from(QUOTE),lot);
        reject(()->tx.execute(s->claims.claimGoWallet(session,third.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);unclaimed(third.id());
    }
    @Test void sameTransactionPinAfterPriceAssessmentCannotSelfLockAndWrongAttemptDoesNotClaim(){
        configurePin();var q=issue();UUID key=UUID.randomUUID();
        assertThatThrownBy(()->pins.verifyOwnInWriteTransaction("528419".toCharArray())).isInstanceOf(IllegalStateException.class);
        tx.executeWithoutResult(s->{jdbc.execute("SET LOCAL lock_timeout='350ms'");
            assertThat(claims.assessGoWalletLocked(session,q.id(),key).payableAmountVnd()).isEqualTo(2468);
            assertThat(pins.verifyOwnInWriteTransaction("111111".toCharArray()).outcome()).isEqualTo(INCORRECT);
        });assertThat(failures()).isEqualTo(1);unclaimed(q.id());
        tx.executeWithoutResult(s->{jdbc.execute("SET LOCAL lock_timeout='350ms'");
            claims.assessGoWalletLocked(session,q.id(),key);
            assertThat(pins.verifyOwnInWriteTransaction("528419".toCharArray()).outcome()).isEqualTo(VERIFIED);
            assertThat(claims.claimGoWallet(session,q.id(),key).price().payableAmountVnd()).isEqualTo(2468);
            s.setRollbackOnly();
        });assertThat(failures()).isEqualTo(1);unclaimed(q.id());
    }
    @Test void standalonePinAfterOwnLockFailsFastRatherThanWaitingOnSuspendedTransaction(){
        configurePin();var q=issue();UUID key=UUID.randomUUID();
        tx.executeWithoutResult(s->{claims.assessGoWalletLocked(session,q.id(),key);long start=System.nanoTime();
            reject(()->pins.verifyOwn("528419".toCharArray()),ErrorCode.VERSION_CONFLICT);
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).isLessThan(3000);s.setRollbackOnly();
        });unclaimed(q.id());assertThat(failures()).isZero();
    }
    @Test void positiveSettlementOneExactDebitPaymentOutboxWithSameIntentReplay(){
        configurePin();jdbc.update("UPDATE wallets SET bonus_balance=1000 WHERE id=?",wallet);
        jdbc.update("UPDATE lots SET exit_grace_minutes=20 WHERE id=?",lot);var q=issue();UUID key=UUID.randomUUID();
        var result=settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray());assertThat(result.settled()).isTrue();
        var receipt=result.receipt();assertThat(receipt.amountVnd()).isEqualTo(2468);assertThat(receipt.graceUntil()).isEqualTo(QUOTE.plusSeconds(1200));
        assertThat(receipt.paidThroughAt()).isEqualTo(QUOTE);assertThat(receipt.paymentId()).isNotNull();
        assertThat(count("SELECT count(*) FROM payments WHERE id=? AND session_id=? AND amount=2468 AND auth_method='PIN' AND status='PAID' AND purpose='PARKING_FEE'",receipt.paymentId(),session)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(98532L);
        assertThat(jdbc.queryForObject("SELECT bonus_balance FROM wallets WHERE id=?",Long.class,wallet)).isZero();
        assertThat(jdbc.queryForObject("SELECT sum(delta) FROM wallet_transactions WHERE payment_id=?",Long.class,receipt.paymentId())).isEqualTo(-2468L);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE payment_id=?",receipt.paymentId())).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='PAID' AND pricing_status='FINALIZED' AND total_fee=2468 AND paid_at IS NOT NULL AND exit_at IS NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM outbox_events WHERE event_key=? AND event_type='BOOKED_WALLET_PAID'",receipt.id())).isEqualTo(1);
        time.set(q.expiresAt().plusSeconds(700));assertThat(settlements.settleWalletPin(session,q.id(),key,null)).isEqualTo(result);
        reject(()->settlements.finalizeNoCharge(session,q.id(),key),ErrorCode.IDEMPOTENCY_CONFLICT);
        reject(()->settlements.settleWalletPin(session,q.id(),UUID.randomUUID(),"528419".toCharArray()),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE reservation_id=? AND status='CONSUMED'",reservation)).isEqualTo(1);
    }
    @Test void configuredZeroHasReceiptButNoPaymentLedgerGraceOrExit(){
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);var q=issue();UUID key=UUID.randomUUID();
        reject(()->settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray()),ErrorCode.VERSION_CONFLICT);unclaimed(q.id());
        var result=settlements.finalizeNoCharge(session,q.id(),key);assertThat(result.settled()).isTrue();var receipt=result.receipt();
        assertThat(receipt.amountVnd()).isZero();assertThat(receipt.paymentId()).isNull();assertThat(receipt.graceUntil()).isNull();assertThat(receipt.zeroReason()).isEqualTo("CONFIGURED_ZERO");
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(count("SELECT count(*) FROM outbox_events WHERE event_key=?",receipt.id())).isZero();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND pricing_status='FINALIZED' AND total_fee=0 AND paid_at IS NULL AND exit_at IS NULL",session)).isEqualTo(1);
        assertThat(settlements.finalizeNoCharge(session,q.id(),key)).isEqualTo(result);
        assertThatThrownBy(()->jdbc.update("DELETE FROM booked_initial_settlements WHERE id=?",receipt.id())).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    @Test void incorrectPinCommitsFailuresNoClaimAndAmbientTransactionRejected(){
        configurePin();var q=issue();UUID key=UUID.randomUUID();
        tx.executeWithoutResult(s->assertThatThrownBy(()->settlements.settleWalletPin(session,q.id(),key,"111111".toCharArray())).isInstanceOf(IllegalStateException.class));assertThat(failures()).isZero();
        for(int i=0;i<4;i++)assertThat(settlements.settleWalletPin(session,q.id(),key,"111111".toCharArray()).rejectedPin()).isEqualTo(INCORRECT);
        assertThat(settlements.settleWalletPin(session,q.id(),key,"111111".toCharArray()).rejectedPin()).isEqualTo(LOCKED);
        assertThat(failures()).isEqualTo(5);assertThat(warnings()).isEqualTo(1);unclaimed(q.id());
        assertThat(settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray()).rejectedPin()).isEqualTo(LOCKED);unclaimed(q.id());
    }
    @Test void settlementScopeExpiryInsufficientAndLateInsertFailureRollback(){
        configurePin();var q=issue();UUID key=UUID.randomUUID();
        principal(foreign,RoleName.DRIVER,null);reject(()->settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray()),ErrorCode.NOT_FOUND);
        principal(driver,RoleName.DRIVER,null);jdbc.update("UPDATE wallets SET main_balance=1 WHERE id=?",wallet);
        reject(()->settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray()),ErrorCode.INSUFFICIENT_FUNDS);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(1L);
        jdbc.update("UPDATE wallets SET main_balance=100000 WHERE id=?",wallet);unclaimed(q.id());
        jdbc.update("INSERT INTO idempotency_records(scope,operation,idempotency_key,request_hash,status,expires_at) VALUES(?,'BOOKED_INITIAL_SETTLEMENT',?,'synthetic','COMPLETED',now()+interval '24 hours')",driver.toString(),key.toString());
        assertThatThrownBy(()->settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray())).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);unclaimed(q.id());
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",session)).isZero();
        time.set(q.expiresAt());reject(()->settlements.settleWalletPin(session,q.id(),UUID.randomUUID(),"528419".toCharArray()),ErrorCode.VERSION_CONFLICT);unclaimed(q.id());
    }
    @Test void concurrentSettlementOneDebitAndReceipt()throws Exception{
        configurePin();var q=issue();UUID key=UUID.randomUUID();var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        Callable<Boolean> call=()->{principal(driver,RoleName.DRIVER,null);try{start.await();return settlements.settleWalletPin(session,q.id(),key,"528419".toCharArray()).settled();}catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.VERSION_CONFLICT);return false;}finally{clear();}};
        try{var a=pool.submit(call);var b=pool.submit(call);start.countDown();assertThat(a.get(10,TimeUnit.SECONDS)||b.get(10,TimeUnit.SECONDS)).isTrue();b.get(10,TimeUnit.SECONDS);}finally{pool.shutdownNow();}
        assertThat(settlements.settleWalletPin(session,q.id(),key,null).settled()).isTrue();
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(97532L);
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",session)).isEqualTo(1);
    }
    @Test void standalonePinAfterAmbientRoleLockFailsFastWithoutAttempt(){
        configurePin();var q=issue();
        // Disposable embedded PG only: bound the pre-fix suspended-transaction wait.
        jdbc.execute("ALTER DATABASE postgres SET lock_timeout='5s'");
        try{
            tx.executeWithoutResult(s->{jdbc.queryForList("SELECT id FROM user_roles WHERE user_id=? FOR UPDATE",UUID.class,driver);
                long start=System.nanoTime();
                reject(()->pins.verifyOwn("111111".toCharArray()),ErrorCode.VERSION_CONFLICT);
                assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).isLessThan(2000L);
                s.setRollbackOnly();
            });
        }finally{jdbc.execute("ALTER DATABASE postgres RESET lock_timeout");}
        assertThat(failures()).isZero();assertThat(warnings()).isZero();unclaimed(q.id());
        assertThat(pins.verifyOwn("528419".toCharArray()).outcome()).isEqualTo(VERIFIED);
    }
    @Test void standalonePinRoleWriterContentionFailsClosedEvenWithoutAmbientTransaction()throws Exception{
        configurePin();var q=issue();
        jdbc.execute("ALTER DATABASE postgres SET lock_timeout='5s'");
        try(var writer=ds.getConnection()){
            writer.setAutoCommit(false);
            try(var lock=writer.prepareStatement("SELECT id FROM user_roles WHERE user_id=? FOR UPDATE")){
                lock.setObject(1,driver);try(var rows=lock.executeQuery()){assertThat(rows.next()).isTrue();}
                long start=System.nanoTime();
                reject(()->pins.verifyOwn("111111".toCharArray()),ErrorCode.VERSION_CONFLICT);
                assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).isLessThan(2000L);
            }finally{writer.rollback();}
        }finally{jdbc.execute("ALTER DATABASE postgres RESET lock_timeout");}
        assertThat(failures()).isZero();assertThat(warnings()).isZero();unclaimed(q.id());
    }
    BookedInitialSettlementService.Receipt paidReceipt(){configurePin();var q=issue();return settlements.settleWalletPin(session,q.id(),UUID.randomUUID(),"528419".toCharArray()).receipt();}
    void assertNoAdditionalPayment(BookedInitialSettlementService.Receipt receipt){
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE payment_id=?",receipt.paymentId())).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM outbox_events WHERE event_key=?",receipt.id())).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND action='BOOKED_WALLET_PAID'",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='PAID' AND pricing_status='FINALIZED' AND total_fee=? AND paid_at IS NOT NULL AND exit_at IS NULL",session,receipt.amountVnd())).isEqualTo(1);
    }
    @Test void latePreviewUsesArchivedPinAndClockWithInclusiveGraceAndNoWrites(){
        var receipt=paidReceipt();assertThat(receipt.amountVnd()).isEqualTo(2468);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",Timestamp.from(QUOTE.plusSeconds(1)),tariff);
        UUID newTariff=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',2,'PUBLISHED',?)",newTariff,lot,Timestamp.from(QUOTE.plusSeconds(1)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,9999)",newTariff);
        Instant boundary=QUOTE.plusSeconds(600);time.set(boundary);var at=latePreview.previewForGo(session);
        assertThat(at.receiptId()).isEqualTo(receipt.id());assertThat(at.tariffId()).isEqualTo(tariff);assertThat(at.tariffVersion()).isEqualTo(1);
        assertThat(at.paidThroughAt()).isEqualTo(QUOTE);assertThat(at.graceUntil()).isEqualTo(boundary);assertThat(at.asOf()).isEqualTo(boundary);
        assertThat(at.withinGrace()).isTrue();assertThat(at.recomputedBaseVnd()).isEqualTo(3702);assertThat(at.additionalBaseVnd()).isZero();
        time.set(boundary.plusNanos(1000));var late=latePreview.previewForGo(session);assertThat(late.withinGrace()).isFalse();
        assertThat(late.asOf()).isEqualTo(boundary.plusNanos(1000));assertThat(late.confirmedPaidBaseVnd()).isEqualTo(2468);assertThat(late.additionalBaseVnd()).isEqualTo(1234);
        assertThat(late.paymentAuthorized()).isFalse();assertThat(late.exitAuthorized()).isFalse();
        assertNoAdditionalPayment(receipt);assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(97532L);
    }
    @Test void latePreviewRejectsForeignRevokedAndMalformedClaimPinPaymentLedger(){
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));
        principal(foreign,RoleName.DRIVER,null);reject(()->latePreview.previewForGo(session),ErrorCode.NOT_FOUND);
        principal(guard,RoleName.GUARD,lot);reject(()->latePreview.previewForGo(session),ErrorCode.FORBIDDEN);
        principal(driver,RoleName.DRIVER,null);jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=?",driver);reject(()->latePreview.previewForGo(session),ErrorCode.FORBIDDEN);
        jdbc.update("UPDATE user_roles SET status='ACTIVE' WHERE user_id=?",driver);
        UUID key=jdbc.queryForObject("SELECT claim_key FROM booked_base_quotes WHERE id=?",UUID.class,receipt.quoteId());
        jdbc.update("UPDATE booked_base_quotes SET claim_key=? WHERE id=?",UUID.randomUUID(),receipt.quoteId());reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE booked_base_quotes SET claim_key=? WHERE id=?",key,receipt.quoteId());
        jdbc.update("UPDATE tariff_rules SET price=7777 WHERE tariff_id=?",tariff);reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariff_rules SET price=1234 WHERE tariff_id=?",tariff);
        jdbc.update("UPDATE payments SET amount=2469 WHERE id=?",receipt.paymentId());reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE payments SET amount=2468 WHERE id=?",receipt.paymentId());assertThat(latePreview.previewForGo(session).additionalBaseVnd()).isEqualTo(1234);
        // Append-only ledger cannot be rewritten; an unexpected additional row instead proves denial.
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,payment_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,?,'MAIN','PARKING_FEE',-1,97531,?)",wallet,receipt.paymentId(),"synthetic-extra-"+UUID.randomUUID());
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
    }
    @Test void latePreviewRejectsDisputeRefundAndDuplicatePayment(){
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));
        jdbc.update("UPDATE payments SET status='DISPUTED' WHERE id=?",receipt.paymentId());reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE payments SET status='PAID' WHERE id=?",receipt.paymentId());
        UUID duplicate=UUID.randomUUID();jdbc.update("INSERT INTO payments(id,lot_id,user_id,session_id,purpose,amount,provider,auth_method,status,idempotency_key) VALUES(?,?,?,?,'PARKING_FEE',1,'WALLET','PIN','PAID',?)",duplicate,lot,driver,session,duplicate.toString());
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);jdbc.update("DELETE FROM payments WHERE id=?",duplicate);
        jdbc.update("INSERT INTO refunds(payment_id,amount,method,reason,requested_by,request_key) VALUES(?,1,'WALLET','Synthetic dispute proof',?,?)",receipt.paymentId(),driver,UUID.randomUUID());
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewRejectsNewRelevantBenefitAndUncertainPolicyButNotOtherLot(){
        var receipt=paidReceipt();Instant asOf=QUOTE.plusSeconds(601);time.set(asOf);
        UUID unrelated=UUID.randomUUID();jdbc.update("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Synthetic other lot',?,'FIXED_VND',100,?,?)",unrelated,other,unrelated.toString(),Timestamp.from(asOf),Timestamp.from(asOf.plusSeconds(300)));
        assertThat(latePreview.previewForGo(session).additionalBaseVnd()).isEqualTo(1234);
        UUID promo=UUID.randomUUID();jdbc.update("INSERT INTO promotions(id,lot_id,scope,title,code,discount_type,discount_value,valid_from,valid_until) VALUES(?,?,'LOT','Synthetic exact current benefit',?,'FIXED_VND',100,?,?)",promo,lot,promo.toString(),Timestamp.from(asOf),Timestamp.from(asOf.plusSeconds(300)));
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE promotions SET active=false WHERE id=?",promo);assertThat(latePreview.previewForGo(session).additionalBaseVnd()).isEqualTo(1234);
        jdbc.update("UPDATE lots SET booked_pricing_policy='UNKNOWN',booked_pricing_policy_version=2,booked_pricing_policy_at=? WHERE id=?",Timestamp.from(asOf),lot);
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewRejectsPendingAndNoChargeWithoutInventingGrace(){
        var q=issue();reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);var zero=issue();
        var receipt=settlements.finalizeNoCharge(session,zero.id(),UUID.randomUUID()).receipt();assertThat(receipt.graceUntil()).isNull();
        time.set(QUOTE.plusSeconds(601));reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND exit_at IS NULL",session)).isEqualTo(1);
    }
    @Test void latePreviewRejectsUnsafeAmountAndClockBeforeConfirmedPayment(){
        long rate=TariffNumericLimits.MAX_SAFE_VND/2;
        jdbc.update("UPDATE tariff_rules SET price=? WHERE tariff_id=?",rate,tariff);jdbc.update("UPDATE wallets SET main_balance=? WHERE id=?",Long.MAX_VALUE,wallet);
        var receipt=paidReceipt();assertThat(receipt.amountVnd()).isEqualTo(rate*2);
        time.set(QUOTE.minusNanos(1000));reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);
        time.set(QUOTE.plusSeconds(601));reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewRejectsOrphanExactReceiptBonusNamespace(){
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));assertThat(latePreview.previewForGo(session).additionalBaseVnd()).isEqualTo(1234);
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'BONUS','PARKING_FEE',-1,0,?)",wallet,"booked:"+receipt.id()+":BONUS");
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewRejectsReceiptNamespaceLinkedToDifferentPayment(){
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));UUID otherPayment=UUID.randomUUID();
        jdbc.update("INSERT INTO payments(id,user_id,purpose,amount,provider,auth_method,status,idempotency_key) VALUES(?,?,'TOPUP',1,'WALLET','PIN','PAID',?)",otherPayment,driver,otherPayment.toString());
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,payment_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,?,'BONUS','PARKING_FEE',-1,0,?)",wallet,otherPayment,"booked:"+receipt.id()+":BONUS");
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewRejectsUnknownReceiptSuffixEvenOnForeignWallet(){
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));UUID foreignWallet=UUID.randomUUID();
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100)",foreignWallet,foreign);
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','PARKING_FEE',-1,99,?)",foreignWallet,"booked:"+receipt.id()+":UNEXPECTED");
        reject(()->latePreview.previewForGo(session),ErrorCode.VERSION_CONFLICT);assertNoAdditionalPayment(receipt);
    }
    @Test void latePreviewAcceptsGenuineSplitAndUnrelatedReceiptNamespaces(){
        jdbc.update("UPDATE wallets SET bonus_balance=1000 WHERE id=?",wallet);
        var receipt=paidReceipt();time.set(QUOTE.plusSeconds(601));
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE payment_id=? AND entry_key IN (?,?)",receipt.paymentId(),"booked:"+receipt.id()+":MAIN","booked:"+receipt.id()+":BONUS")).isEqualTo(2);
        jdbc.update("INSERT INTO wallet_transactions(wallet_id,balance_type,type,delta,balance_after,entry_key) VALUES(?,'MAIN','TOPUP',1,98533,?),(?,'MAIN','TOPUP',1,98534,?)",wallet,"booked:"+UUID.randomUUID()+":MAIN",wallet,"booked:"+receipt.id()+"-other:MAIN");
        var late=latePreview.previewForGo(session);assertThat(late.confirmedPaidBaseVnd()).isEqualTo(2468);assertThat(late.additionalBaseVnd()).isEqualTo(1234);
        assertThat(late.paymentAuthorized()).isFalse();assertThat(late.exitAuthorized()).isFalse();
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE payment_id=?",receipt.paymentId())).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='PAID' AND exit_at IS NULL",session)).isEqualTo(1);
    }
}
