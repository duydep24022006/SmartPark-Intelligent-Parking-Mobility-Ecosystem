package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class ParkingTariffPublicationIntegrationTest {
    static EmbeddedPostgres pg;
    static final Instant NOW=Instant.parse("2026-12-30T01:00:00Z");
    @BeforeAll static void start() throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop() throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");
        r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager manager;
    @Autowired TenantAuthorizationService auth;
    @Autowired AuditService audit;
    ParkingTariffPublicationService service;
    ParkingTariffQuoteService quotes;
    UUID lot,other,actor;
    @BeforeEach void seed(){
        lot=UUID.randomUUID();other=UUID.randomUUID();actor=UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic tariff actor','synthetic')",actor,actor+"@example.invalid","T-"+actor.toString().substring(0,12));
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"Fixture "+lot,lot.toString(),other,"Fixture "+other,other.toString());
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',10,1),(?,'CAR',10,1)",lot,other);
        service=new ParkingTariffPublicationService(jdbc,manager,auth,audit,Clock.fixed(NOW,ZoneOffset.UTC));
        quotes=new ParkingTariffQuoteService(new ParkingTariffCatalog(jdbc));principal(RoleName.OWNER,lot);
    }
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    void principal(RoleName role,UUID scope){
        var p=new SmartParkPrincipal(actor,"SYNTHETIC",PortalType.PARTNER,UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,ErrorCode code){
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));
    }
    @Test void draftEditPublishAndVersionPin(){
        var first=service.createDraft(lot,VehicleType.CAR,30,1234,"Synthetic draft");
        assertThatThrownBy(()->quotes.quote(lot,VehicleType.CAR,NOW,NOW.plusSeconds(1))).isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
        service.replaceDraft(lot,first.id(),30,2345,"Synthetic edit");
        service.publish(lot,first.id(),NOW,"Synthetic publish");
        assertThat(quotes.quote(lot,VehicleType.CAR,NOW,NOW.plusSeconds(1801)).amountVnd()).isEqualTo(4690);
        reject(()->service.replaceDraft(lot,first.id(),30,1,"Edit published"),ErrorCode.VERSION_CONFLICT);
        reject(()->service.publish(lot,first.id(),NOW.plusSeconds(60),"Republish version"),ErrorCode.VERSION_CONFLICT);
        var second=service.createDraft(lot,VehicleType.CAR,60,9000,"Next draft");
        assertThat(second.version()).isEqualTo(first.version()+1);
        service.publish(lot,second.id(),NOW.plusSeconds(3600),"Future publish");
        assertThat(quotes.quote(lot,VehicleType.CAR,NOW.plusSeconds(3599),NOW.plusSeconds(3601)).tariff().id()).isEqualTo(first.id());
        assertThat(quotes.quote(lot,VehicleType.CAR,NOW.plusSeconds(3600),NOW.plusSeconds(3601)).amountVnd()).isEqualTo(9000);
        assertThat(new ParkingTariffCatalog(jdbc).loadPinned(first.id(),lot,VehicleType.CAR,first.version()).id()).isEqualTo(first.id());
        assertThat(count("SELECT count(*) FROM audit_logs WHERE actor_id=? AND lot_id=? AND action IN ('TARIFF_DRAFT_CREATED','TARIFF_DRAFT_UPDATED','TARIFF_PUBLISHED')",actor,lot)).isEqualTo(5);
    }
    @Test void roleLotAndDraftScopeAreEnforced(){
        reject(()->service.createDraft(other,VehicleType.CAR,30,1000,"Cross lot"),ErrorCode.FORBIDDEN);
        principal(RoleName.GUARD,lot);reject(()->service.createDraft(lot,VehicleType.CAR,30,1000,"No guard edit"),ErrorCode.FORBIDDEN);
        principal(RoleName.MANAGER,lot);var draft=service.createDraft(lot,VehicleType.CAR,30,1000,"Manager draft");
        principal(RoleName.OWNER,other);reject(()->service.publish(other,draft.id(),NOW,"Wrong lot id"),ErrorCode.NOT_FOUND);
        assertThat(count("SELECT count(*) FROM tariffs WHERE id=? AND status='DRAFT'",draft.id())).isEqualTo(1);
    }
    @Test void invalidDraftAndUnscheduledLegacyFailClosed(){
        reject(()->service.createDraft(lot,VehicleType.CAR,0,1000,"Invalid duration"),ErrorCode.VALIDATION_ERROR);
        reject(()->service.createDraft(lot,VehicleType.CAR,30,-1,"Invalid price"),ErrorCode.VALIDATION_ERROR);
        reject(()->service.createDraft(lot,VehicleType.MOTORBIKE,30,1000,"Unconfigured class"),ErrorCode.VALIDATION_ERROR);
        var draft=service.createDraft(lot,VehicleType.CAR,30,1000,"Valid draft");
        reject(()->service.publish(lot,draft.id(),NOW.minusSeconds(1),"Past publish"),ErrorCode.VALIDATION_ERROR);
        jdbc.update("INSERT INTO tariffs(lot_id,vehicle_type,version,status) VALUES(?,'CAR',99,'PUBLISHED')",lot);
        reject(()->service.publish(lot,draft.id(),NOW,"Unsafe legacy schedule"),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM tariffs WHERE id=? AND status='DRAFT'",draft.id())).isEqualTo(1);
    }
    @Test void concurrentSameStartOnlyOnePublishWins()throws Exception{
        var first=service.createDraft(lot,VehicleType.CAR,30,1000,"First draft");
        var second=service.createDraft(lot,VehicleType.CAR,30,2000,"Second draft");
        var pool=Executors.newFixedThreadPool(2);var latch=new CountDownLatch(1);var wins=new AtomicInteger();var conflicts=new AtomicInteger();
        try{
            var tasks=new ArrayList<Future<?>>();
            for(UUID id:List.of(first.id(),second.id()))tasks.add(pool.submit(()->{
                principal(RoleName.OWNER,lot);
                try{latch.await();service.publish(lot,id,NOW,"Concurrent publish");wins.incrementAndGet();}
                catch(ApiException e){if(e.errorCode()!=ErrorCode.VERSION_CONFLICT)throw e;conflicts.incrementAndGet();}
                finally{clear();}return null;
            }));
            latch.countDown();for(var task:tasks)task.get(10,TimeUnit.SECONDS);
        }finally{pool.shutdownNow();}
        assertThat(wins.get()).isEqualTo(1);assertThat(conflicts.get()).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM tariffs WHERE lot_id=? AND status='PUBLISHED'",lot)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM tariffs WHERE lot_id=? AND status='DRAFT'",lot)).isEqualTo(1);
    }
    @Test void publicationAndPriorWindowCloseRollBackWithAuditFailure(){
        var old=service.createDraft(lot,VehicleType.CAR,30,1000,"Old draft");
        service.publish(lot,old.id(),NOW,"Publish old");
        var next=service.createDraft(lot,VehicleType.CAR,60,2000,"New draft");
        AuditService failOnPublish=new AuditService(null,Clock.fixed(NOW,ZoneOffset.UTC)){
            @Override public void record(UUID actorId,UUID lotId,String action,String entityType,UUID entityId,
                    Map<String,Object> before,Map<String,Object> after,String why){
                if("TARIFF_PUBLISHED".equals(action))throw new IllegalStateException("Synthetic audit unavailable");
                audit.record(actorId,lotId,action,entityType,entityId,before,after,why);
            }
        };
        var failing=new ParkingTariffPublicationService(jdbc,manager,auth,failOnPublish,Clock.fixed(NOW,ZoneOffset.UTC));
        assertThatThrownBy(()->failing.publish(lot,next.id(),NOW.plusSeconds(60),"Fail after close"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(count("SELECT count(*) FROM tariffs WHERE id=? AND status='PUBLISHED' AND effective_to IS NULL",old.id())).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM tariffs WHERE id=? AND status='DRAFT' AND effective_from IS NULL",next.id())).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND action='TARIFF_WINDOW_CLOSED'",old.id())).isZero();
        assertThat(quotes.quote(lot,VehicleType.CAR,NOW.plusSeconds(60),NOW.plusSeconds(61)).tariff().id()).isEqualTo(old.id());
    }

    @Test void concurrentDraftCreationAllocatesDistinctVersions()throws Exception{
        var pool=Executors.newFixedThreadPool(2);var latch=new CountDownLatch(1);
        try{
            Callable<Integer> create=()->{principal(RoleName.MANAGER,lot);try{latch.await();return service.createDraft(lot,VehicleType.CAR,30,1000,"Concurrent draft").version();}finally{clear();}};
            var left=pool.submit(create);var right=pool.submit(create);latch.countDown();
            assertThat(List.of(left.get(10,TimeUnit.SECONDS),right.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(1,2);
        }finally{pool.shutdownNow();}
    }
    @Test void invalidRuleOrOverlappingScheduleNeverPublish(){
        var draft=service.createDraft(lot,VehicleType.CAR,30,1000,"Valid draft");
        jdbc.update("UPDATE tariff_rules SET day_mask=1 WHERE tariff_id=?",draft.id());
        reject(()->service.publish(lot,draft.id(),NOW,"Partial day unsupported"),ErrorCode.VALIDATION_ERROR);
        assertThat(count("SELECT count(*) FROM tariffs WHERE id=? AND status='DRAFT'",draft.id())).isEqualTo(1);
        service.replaceDraft(lot,draft.id(),30,1000,"Repair draft");
        var future=service.createDraft(lot,VehicleType.CAR,60,2000,"Scheduled future");
        service.publish(lot,future.id(),NOW.plusSeconds(3600),"Publish future");
        reject(()->service.publish(lot,draft.id(),NOW,"Out of order schedule"),ErrorCode.VERSION_CONFLICT);
    }
}