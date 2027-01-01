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
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import javax.sql.DataSource;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

class BookedFeePreviewIntegrationTest {
    static EmbeddedPostgres pg;
    static DataSource ds;
    static JdbcTemplate jdbc;
    static final Instant QUOTE=Instant.parse("2026-12-30T02:00:00Z"), ENTRY=QUOTE.minusSeconds(3600);
    UUID lot,other,driver,guard,foreign,vehicle,reservation,gate,tariff,session,wallet;
    BookedFeePreviewService service;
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
        service=new BookedFeePreviewService(jdbc,new JdbcTransactionManager(ds),new TenantAuthorizationService(),catalog,
                new ParkingTariffQuoteService(catalog),Clock.fixed(QUOTE.plusSeconds(60),ZoneOffset.UTC));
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
    @Test void exactElapsedFromStoredEntryAndArchivedPinNotNewRate(){
        var first=service.previewForPartner(lot,session,QUOTE);
        assertThat(first.baseAmountVnd()).isEqualTo(2468);assertThat(first.tariffId()).isEqualTo(tariff);
        assertThat(first.entryAt()).isEqualTo(ENTRY);assertThat(first.paymentAuthorized()).isFalse();
        assertThat(first.pricingStatus()).isEqualTo("PENDING_CALCULATION");
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",Timestamp.from(ENTRY.plusSeconds(60)),tariff);
        UUID newer=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',2,'PUBLISHED',?)",newer,lot,Timestamp.from(ENTRY.plusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,9000)",newer);
        var archived=service.previewForPartner(lot,session,QUOTE.plusNanos(1000));
        assertThat(archived.tariffId()).isEqualTo(tariff);assertThat(archived.tariffVersion()).isEqualTo(1);assertThat(archived.baseAmountVnd()).isEqualTo(3702);
        principal(driver,RoleName.DRIVER,null);
        assertThat(service.previewForGo(session,QUOTE).baseAmountVnd()).isEqualTo(2468);
        untouched();
    }
    @Test void invalidScopeStatusAndTimestampNeverMutate(){
        reject(()->service.previewForPartner(other,session,QUOTE),ErrorCode.FORBIDDEN);
        principal(foreign,RoleName.OWNER,other);reject(()->service.previewForPartner(other,session,QUOTE),ErrorCode.NOT_FOUND);
        principal(foreign,RoleName.DRIVER,null);reject(()->service.previewForGo(session,QUOTE),ErrorCode.NOT_FOUND);
        principal(driver,RoleName.GUEST,null);reject(()->service.previewForGo(session,QUOTE),ErrorCode.FORBIDDEN);
        principal(guard,RoleName.GUARD,lot);
        for(Instant invalid:List.of(ENTRY.minusNanos(1000),QUOTE.plusSeconds(61),QUOTE.plusNanos(1)))
            reject(()->service.previewForPartner(lot,session,invalid),ErrorCode.VALIDATION_ERROR);
        untouched();
        jdbc.update("UPDATE parking_sessions SET pricing_status='FINALIZED',pricing_finalized_at=? WHERE id=?",Timestamp.from(QUOTE),session);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='FINALIZED' AND total_fee=0",session)).isEqualTo(1);
    }
    @Test void zeroIsOnlyBaseQuoteAndUnsafeOrOverflowRejected(){
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);
        var zero=service.previewForPartner(lot,session,QUOTE);assertThat(zero.baseAmountVnd()).isZero();assertThat(zero.paymentAuthorized()).isFalse();untouched();
        jdbc.update("UPDATE tariff_rules SET price=? WHERE tariff_id=?",TariffNumericLimits.MAX_SAFE_VND,tariff);
        assertThat(service.previewForPartner(lot,session,ENTRY.plusSeconds(1)).baseAmountVnd()).isEqualTo(TariffNumericLimits.MAX_SAFE_VND);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VALIDATION_ERROR);
        jdbc.update("UPDATE tariff_rules SET price=?,block_minutes=1 WHERE tariff_id=?",TariffNumericLimits.MAX_SAFE_VND,tariff);
        jdbc.update("UPDATE parking_sessions SET entry_at=? WHERE id=?",Timestamp.from(QUOTE.minusSeconds(172800)),session);
        jdbc.update("UPDATE tariffs SET effective_from=? WHERE id=?",Timestamp.from(QUOTE.minusSeconds(172860)),tariff);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VALIDATION_ERROR);
        untouched();
    }
    @Test void mismatchedPinUnsupportedRulesAndInvalidVersionFailClosed(){
        jdbc.update("UPDATE parking_sessions SET pricing_tariff_version=2 WHERE id=?",session);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE parking_sessions SET pricing_tariff_version=1 WHERE id=?",session);
        jdbc.update("UPDATE tariffs SET status='DRAFT' WHERE id=?",tariff);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET status='PUBLISHED' WHERE id=?",tariff);
        jdbc.update("UPDATE tariff_rules SET day_mask=1 WHERE tariff_id=?",tariff);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        untouched();
    }
    @Test void foreignTariffWrongClassLegacyAndHistoricalWindowRejected(){
        UUID otherRate=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",otherRate,other,Timestamp.from(ENTRY.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,999)",otherRate);
        jdbc.update("UPDATE parking_sessions SET tariff_id=? WHERE id=?",otherRate,session);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        UUID wrongClass=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'MOTORBIKE',1,'PUBLISHED',?)",wrongClass,lot,Timestamp.from(ENTRY.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,999)",wrongClass);
        jdbc.update("UPDATE parking_sessions SET tariff_id=? WHERE id=?",wrongClass,session);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE parking_sessions SET tariff_id=? WHERE id=?",tariff,session);
        jdbc.update("UPDATE tariffs SET effective_to=? WHERE id=?",Timestamp.from(ENTRY),tariff);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_to=NULL WHERE id=?",tariff);untouched();
        jdbc.update("UPDATE parking_sessions SET pricing_status='LEGACY',pricing_tariff_version=NULL,total_fee=999 WHERE id=?",session);
        reject(()->service.previewForPartner(lot,session,QUOTE),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='LEGACY' AND total_fee=999",session)).isEqualTo(1);
    }
    @Test void concurrentReadOnlyPreviewsAgreeAndLeavePaymentUnfinalized()throws Exception{
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try{
            var p=pool.submit(()->{principal(guard,RoleName.GUARD,lot);try{start.await();return service.previewForPartner(lot,session,QUOTE);}finally{clear();}});
            var g=pool.submit(()->{principal(driver,RoleName.DRIVER,null);try{start.await();return service.previewForGo(session,QUOTE);}finally{clear();}});
            start.countDown();assertThat(p.get(10,TimeUnit.SECONDS)).isEqualTo(g.get(10,TimeUnit.SECONDS));
        }finally{pool.shutdownNow();}
        untouched();
    }
}