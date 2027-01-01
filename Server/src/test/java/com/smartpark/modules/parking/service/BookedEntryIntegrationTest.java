package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.*;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.parking.dto.request.GateExitRequest;
import com.smartpark.modules.parking.dto.request.GatePayRequest;
import com.smartpark.modules.parking.dto.request.RecordEntryRequest;
import com.smartpark.modules.parking.repository.ParkingOccupancyQueryAdapter;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.dao.DataIntegrityViolationException;
import com.smartpark.modules.wallet.service.GoCustomerService;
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
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

@SpringBootTest
@ActiveProfiles("test")
class BookedEntryIntegrationTest {
    static EmbeddedPostgres pg;
    static final Instant NOW=Instant.parse("2026-12-30T01:00:00Z");
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @Autowired JdbcTemplate jdbc;@Autowired PlatformTransactionManager manager;@Autowired TenantAuthorizationService auth;
    @Autowired AuditService audit;@Autowired PartnerParkingService partner;@Autowired GoCustomerService go;
    @Autowired ParkingTariffCatalog catalog;@Autowired ParkingTariffQuoteService quotes;
    UUID lot,other,driver,guard,otherUser,vehicle,reservation,hold,gate,exitGate,tariff,wallet;
    EntryQrService qr;BookedEntryService entry;String raw,actual;
    @BeforeEach void seed(){
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();guard=UUID.randomUUID();otherUser=UUID.randomUUID();
        vehicle=UUID.randomUUID();reservation=UUID.randomUUID();hold=UUID.randomUUID();gate=UUID.randomUUID();exitGate=UUID.randomUUID();tariff=UUID.randomUUID();wallet=UUID.randomUUID();
        for(UUID id:List.of(driver,guard,otherUser))
            jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic entry actor','synthetic')",id,id+"@example.invalid","B-"+id.toString().substring(0,12));
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"ENTRY "+lot,lot.toString(),other,"ENTRY "+other,other.toString());
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,NULL,'DRIVER'),(?,?,'GUARD'),(?,?,'OWNER')",driver,guard,lot,otherUser,other);
        jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100000)",wallet,driver);
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',1,1)",lot);
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY'),(?,?,'OUT','EXIT')",gate,lot,exitGate,lot);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'MANUAL_ENTRY',true),(?,'QR_SCAN',true),(?,'PHOTO_CAPTURE',true)",lot,lot,lot);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",tariff,lot,Timestamp.from(NOW.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",tariff);
        String booked="B"+vehicle.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        actual="A"+reservation.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,booked);
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CONFIRMED','CAR')",
                reservation,lot,driver,vehicle,Timestamp.from(NOW.minusSeconds(30)),Timestamp.from(NOW.plusSeconds(120)));
        jdbc.update("INSERT INTO capacity_holds(id,lot_id,vehicle_type,reservation_id,status,expires_at) VALUES(?,?,'CAR',?,'HELD',?)",hold,lot,reservation,Timestamp.from(NOW.plusSeconds(120)));
        qr=new EntryQrService(jdbc,manager,auth,Clock.fixed(NOW,ZoneOffset.UTC));
        entry=new BookedEntryService(jdbc,manager,auth,qr,catalog,quotes,audit,Clock.fixed(NOW,ZoneOffset.UTC));
        principal(driver,RoleName.DRIVER,null);raw=qr.issue(reservation).qrToken();principal(guard,RoleName.GUARD,lot);
    }
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    void principal(UUID user,RoleName role,UUID scope){
        var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,ErrorCode code){
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));
    }
    BookedEntryService.Command command(boolean confirmed,VehicleType type,BookedEntryService.EvidenceState evidence,String reason){
        return new BookedEntryService.Command(raw,gate,actual,type,confirmed,evidence,reason);
    }
    BookedEntryService.Command normal(){return command(true,VehicleType.CAR,BookedEntryService.EvidenceState.PENDING_UPLOAD,null);}
    void untouched(){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",reservation)).isZero();
        assertThat(count("SELECT count(*) FROM reservations WHERE id=? AND status='CONFIRMED'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='HELD'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
    }
    @Test void fullOwnHeldSlotConvertsAndPendingCannotBeTreatedAsFree(){
        UUID borrowed=UUID.randomUUID();jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",borrowed,otherUser,actual);
        var result=entry.recordConfirmed(lot,normal());
        assertThat(result.pricingStatus()).isEqualTo("PENDING_CALCULATION");assertThat(result.tariffId()).isEqualTo(tariff);
        UUID session=result.sessionId();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND user_id=? AND reservation_id=? AND vehicle_id IS NULL AND plate_normalized=? AND tariff_id=? AND pricing_tariff_version=1 AND pricing_status='PENDING_CALCULATION'",session,driver,reservation,actual,tariff)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='CONSUMED'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM reservations WHERE id=? AND status='CHECKED_IN'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE actor_id=? AND entity_id=? AND action='BOOKED_ENTRY_CONFIRMED'",guard,session)).isEqualTo(1);
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.QR_INVALID);
        reject(()->partner.markSessionPaid(lot,session,new GatePayRequest(actual,null,null)),ErrorCode.VERSION_CONFLICT);
        reject(()->partner.confirmSessionExit(lot,session,new GateExitRequest(actual,null,null)),ErrorCode.VERSION_CONFLICT);
        principal(driver,RoleName.DRIVER,null);reject(()->go.payMySession(session,"pending-booked"),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND paid_at IS NULL AND exit_at IS NULL",session)).isEqualTo(1);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET status='PAID' WHERE id=?",session)).isInstanceOf(DataIntegrityViolationException.class);
    }
    @Test void explicitConfiguredZeroFinalizedCannotBypassDedicatedExitAuthority(){
        jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);
        UUID session=entry.recordConfirmed(lot,normal()).sessionId();
        // Fixture only: production finalization is not exposed in this candidate.
        jdbc.update("UPDATE parking_sessions SET pricing_status='FINALIZED',pricing_finalized_at=? WHERE id=?",Timestamp.from(NOW.plusSeconds(1)),session);
        String exitQr="SP-QR-"+TokenHasher.generateOpaqueToken();
        jdbc.update("INSERT INTO smartpass_qr_tokens(user_id,token_hash,expires_at) VALUES(?,?,?)",driver,TokenHasher.sha256Hex(exitQr),Timestamp.from(Instant.now().plusSeconds(60)));
        reject(()->partner.confirmSessionExit(lot,session,new GateExitRequest(actual,exitQr,null)),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND status='ACTIVE' AND exit_at IS NULL",session)).isEqualTo(1);
    }
    @Test void physicalEvidenceCapabilityAndClassFailuresLeaveEverythingUntouched(){
        reject(()->entry.recordConfirmed(lot,command(false,VehicleType.CAR,BookedEntryService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.VALIDATION_ERROR);
        reject(()->entry.recordConfirmed(lot,command(true,VehicleType.MOTORBIKE,BookedEntryService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.VERSION_CONFLICT);
        reject(()->entry.recordConfirmed(lot,command(true,VehicleType.CAR,BookedEntryService.EvidenceState.MISSING_MANUAL,"")),ErrorCode.VALIDATION_ERROR);
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.VERSION_CONFLICT);untouched();
        var result=entry.recordConfirmed(lot,command(true,VehicleType.CAR,BookedEntryService.EvidenceState.MISSING_MANUAL,"Synthetic camera unavailable"));
        assertThat(result.evidenceState()).isEqualTo(BookedEntryService.EvidenceState.MISSING_MANUAL);
    }
    @Test void tariffCapacityAndAuditFailureRollBack(){
        jdbc.update("DELETE FROM tariff_rules WHERE tariff_id=?",tariff);
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.VERSION_CONFLICT);untouched();
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",tariff);
        UUID excess=UUID.randomUUID();jdbc.update("INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,vehicle_type) VALUES(?,?,?,?,?,'CAR')",excess,lot,"X"+excess.toString().substring(0,8).toUpperCase(Locale.ROOT),gate,tariff);
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.CAPACITY_FULL);untouched();
        jdbc.update("UPDATE parking_sessions SET status='COMPLETED' WHERE id=?",excess);
        AuditService failing=new AuditService(null,Clock.fixed(NOW,ZoneOffset.UTC)){
            @Override public void record(UUID actor,UUID scope,String action,String entity,UUID id,Map<String,Object> before,Map<String,Object> after,String reason){throw new IllegalStateException("Synthetic audit failed");}
        };
        var failingEntry=new BookedEntryService(jdbc,manager,auth,qr,catalog,quotes,failing,Clock.fixed(NOW,ZoneOffset.UTC));
        assertThatThrownBy(()->failingEntry.recordConfirmed(lot,normal())).isInstanceOf(IllegalStateException.class);untouched();
    }
    @Test void expiredForeignScopeMissingHoldAndClosedEntryNeverMutate(){
        principal(otherUser,RoleName.OWNER,other);reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.FORBIDDEN);
        principal(guard,RoleName.GUARD,lot);
        var later=Clock.fixed(NOW.plusSeconds(60),ZoneOffset.UTC);
        var expiredQr=new EntryQrService(jdbc,manager,auth,later);
        var expiredEntry=new BookedEntryService(jdbc,manager,auth,expiredQr,catalog,quotes,audit,later);
        reject(()->expiredEntry.recordConfirmed(lot,normal()),ErrorCode.QR_EXPIRED);
        jdbc.update("UPDATE capacity_holds SET vehicle_type='MOTORBIKE' WHERE id=?",hold);
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.QR_INVALID);
        jdbc.update("UPDATE capacity_holds SET vehicle_type='CAR' WHERE id=?",hold);
        jdbc.update("INSERT INTO lot_availability_versions(lot_id,version,opening_hours_json,accept_entry,reason,effective_at) VALUES(?,1,'{}'::jsonb,false,'Synthetic closure',?)",lot,Timestamp.from(NOW.minusSeconds(1)));
        reject(()->entry.recordConfirmed(lot,normal()),ErrorCode.VERSION_CONFLICT);untouched();
    }

    @Test void legacyWalkInCannotStealOwnHeldSlotDuringConcurrentBookedEntry()throws Exception{
        Clock fixed=Clock.fixed(NOW,ZoneOffset.UTC);
        var legacy=new PartnerParkingService(jdbc,auth,new ParkingOccupancyQueryAdapter(jdbc,fixed),audit,fixed);
        var legacyTx=new TransactionTemplate(manager);
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        String walkin="W"+reservation.toString().replace("-","").substring(0,9).toUpperCase(Locale.ROOT);
        try{
            var reserved=pool.submit(()->{principal(guard,RoleName.GUARD,lot);try{start.await();return entry.recordConfirmed(lot,normal()).sessionId();}finally{clear();}});
            var competing=pool.submit(()->{principal(guard,RoleName.GUARD,lot);try{start.await();reject(()->legacyTx.execute(st->legacy.recordEntry(lot,new RecordEntryRequest(walkin,"CAR",null))),ErrorCode.CAPACITY_FULL);return true;}finally{clear();}});
            start.countDown();assertThat(reserved.get(10,TimeUnit.SECONDS)).isNotNull();assertThat(competing.get(10,TimeUnit.SECONDS)).isTrue();
        }finally{pool.shutdownNow();}
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=? AND status='ACTIVE'",lot)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='CONSUMED'",hold)).isEqualTo(1);
    }
    @Test void concurrentSameCredentialOnlyOneAdmission()throws Exception{
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try{
            Callable<Boolean> attempt=()->{principal(guard,RoleName.GUARD,lot);try{start.await();entry.recordConfirmed(lot,normal());return true;}catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.QR_INVALID);return false;}finally{clear();}};
            var a=pool.submit(attempt);var b=pool.submit(attempt);start.countDown();
            assertThat(List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        }finally{pool.shutdownNow();}
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=? AND status='ACTIVE'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NOT NULL",reservation)).isEqualTo(1);
    }
}