package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.TariffNumericLimits;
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

class BookedBaseQuoteIntegrationTest {
    static EmbeddedPostgres pg;
    static DataSource ds;
    static JdbcTemplate jdbc;
    static final Instant QUOTE=Instant.parse("2026-12-30T02:00:00Z"), ENTRY=QUOTE.minusSeconds(3600);
    UUID lot,other,driver,guard,foreign,vehicle,reservation,gate,tariff,session,wallet;
    BookedBaseQuoteService service; TransactionTemplate tx; static UUID oldLot; AtomicReference<Instant> time;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();ds=pg.getPostgresDatabase();
        Flyway.configure().dataSource(ds).target("17").load().migrate();jdbc=new JdbcTemplate(ds);
        oldLot=UUID.randomUUID();jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,'Legacy lot','Demo',0,0)",oldLot);
        Flyway.configure().dataSource(ds).load().migrate();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    @BeforeEach void seed(){
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();guard=UUID.randomUUID();foreign=UUID.randomUUID();vehicle=UUID.randomUUID();
        reservation=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();session=UUID.randomUUID();wallet=UUID.randomUUID();
        for(UUID id:List.of(driver,guard,foreign))jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic fee actor','synthetic')",id,id+"@example.invalid","F-"+id.toString().substring(0,12));
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"Fee "+lot,lot.toString(),other,"Fee "+other,other.toString());
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100000)",wallet,driver);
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
        var catalog=new ParkingTariffCatalog(jdbc);
        time=new AtomicReference<>(QUOTE);Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId z){return this;}public Instant instant(){return time.get();}};
        var manager=new JdbcTransactionManager(ds);tx=new TransactionTemplate(manager);var auth=new TenantAuthorizationService();
        var preview=new BookedFeePreviewService(jdbc,manager,auth,catalog,new ParkingTariffQuoteService(catalog),clock);
        service=new BookedBaseQuoteService(jdbc,manager,auth,preview,clock);
        principal(guard,RoleName.GUARD,lot);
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
    @Test void migrationPreservesExistingGraceAndUsesNewDefault(){
        assertThat(jdbc.queryForObject("SELECT exit_grace_minutes FROM lots WHERE id=?",Integer.class,oldLot)).isEqualTo(15);
        assertThat(jdbc.queryForObject("SELECT exit_grace_minutes FROM lots WHERE id=?",Integer.class,lot)).isEqualTo(10);
        jdbc.update("UPDATE lots SET exit_grace_minutes=22 WHERE id=?",lot);
        var q=service.issueForPartner(lot,session,UUID.randomUUID());assertThat(q.graceMinutes()).isEqualTo(22);
        jdbc.update("UPDATE lots SET exit_grace_minutes=5 WHERE id=?",lot);
        assertThat(q.graceMinutes()).isEqualTo(22);untouched();
    }
    @Test void stableReplayExpiryExactBoundaryAndSupersession(){
        UUID key=UUID.randomUUID();var q=service.issueForPartner(lot,session,key);
        assertThat(q.baseAmountVnd()).isEqualTo(2468);assertThat(q.blockMinutes()).isEqualTo(30);assertThat(q.blockPriceVnd()).isEqualTo(1234);
        assertThat(q.issuedAt()).isEqualTo(QUOTE);assertThat(q.expiresAt()).isEqualTo(QUOTE.plusSeconds(300));assertThat(q.paymentAuthorized()).isFalse();
        time.set(q.expiresAt().minusNanos(1000));assertThat(service.issueForPartner(lot,session,key)).isEqualTo(q);
        time.set(q.expiresAt());reject(()->service.issueForPartner(lot,session,key),ErrorCode.VERSION_CONFLICT);
        reject(()->tx.execute(s->service.claimBaseForPartner(lot,session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
        var next=service.issueForPartner(lot,session,UUID.randomUUID());assertThat(next.id()).isNotEqualTo(q.id());
        reject(()->service.issueForPartner(lot,session,key),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE session_id=? AND superseded_at IS NULL",session)).isEqualTo(1);untouched();
    }
    @Test void claimMustJoinTransactionRollbackAndStableReplay(){
        var q=service.issueForPartner(lot,session,UUID.randomUUID());UUID key=UUID.randomUUID();
        assertThatThrownBy(()->service.claimBaseForPartner(lot,session,q.id(),key)).isInstanceOf(IllegalStateException.class);
        tx.executeWithoutResult(s->{assertThat(service.claimBaseForPartner(lot,session,q.id(),key)).isEqualTo(q);s.setRollbackOnly();});
        assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE id=? AND claim_key IS NULL",q.id())).isEqualTo(1);
        assertThat(tx.<BookedBaseQuoteService.BaseQuote>execute(s->service.claimBaseForPartner(lot,session,q.id(),key))).isEqualTo(q);
        assertThat(tx.<BookedBaseQuoteService.BaseQuote>execute(s->service.claimBaseForPartner(lot,session,q.id(),key))).isEqualTo(q);
        reject(()->tx.execute(s->service.claimBaseForPartner(lot,session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
        reject(()->service.issueForPartner(lot,session,UUID.randomUUID()),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM booked_base_quotes WHERE id=? AND claim_key=?",q.id(),key)).isEqualTo(1);untouched();
    }
    @Test void scopedActorAndPortalAndChangedPinOrRateRejected(){
        var q=service.issueForPartner(lot,session,UUID.randomUUID());
        principal(foreign,RoleName.OWNER,other);reject(()->service.issueForPartner(other,session,UUID.randomUUID()),ErrorCode.NOT_FOUND);
        principal(driver,RoleName.DRIVER,null);reject(()->tx.execute(s->service.claimBaseForGo(session,q.id(),UUID.randomUUID())),ErrorCode.NOT_FOUND);
        principal(foreign,RoleName.GUARD,lot);reject(()->tx.execute(s->service.claimBaseForPartner(lot,session,q.id(),UUID.randomUUID())),ErrorCode.NOT_FOUND);
        principal(guard,RoleName.GUARD,lot);jdbc.update("UPDATE tariff_rules SET price=1235 WHERE tariff_id=?",tariff);
        reject(()->tx.execute(s->service.claimBaseForPartner(lot,session,q.id(),UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);var zero=service.issueForPartner(lot,session,UUID.randomUUID());
        assertThat(zero.baseAmountVnd()).isZero();assertThat(zero.blockPriceVnd()).isZero();assertThat(zero.paymentAuthorized()).isFalse();untouched();
    }
    @Test void concurrentIssuanceOneCurrentAndConcurrentClaimOneWinner()throws Exception{
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try{
            var a=pool.submit(()->{principal(guard,RoleName.GUARD,lot);try{start.await();return service.issueForPartner(lot,session,UUID.randomUUID());}finally{clear();}});
            var b=pool.submit(()->{principal(guard,RoleName.GUARD,lot);try{start.await();return service.issueForPartner(lot,session,UUID.randomUUID());}finally{clear();}});
            start.countDown();var one=a.get(10,TimeUnit.SECONDS);var two=b.get(10,TimeUnit.SECONDS);assertThat(one.id()).isNotEqualTo(two.id());
            UUID current=jdbc.queryForObject("SELECT id FROM booked_base_quotes WHERE session_id=? AND superseded_at IS NULL",UUID.class,session);
            UUID stale=current.equals(one.id())?two.id():one.id();
            reject(()->tx.execute(s->service.claimBaseForPartner(lot,session,stale,UUID.randomUUID())),ErrorCode.VERSION_CONFLICT);
            var barrier=new CountDownLatch(1);
            Callable<Boolean> claim=()->{principal(guard,RoleName.GUARD,lot);try{barrier.await();tx.execute(s->service.claimBaseForPartner(lot,session,current,UUID.randomUUID()));return true;}
                catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.VERSION_CONFLICT);return false;}finally{clear();}};
            var c=pool.submit(claim);var d=pool.submit(claim);barrier.countDown();assertThat(List.of(c.get(10,TimeUnit.SECONDS),d.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        }finally{pool.shutdownNow();}
        untouched();
    }
}