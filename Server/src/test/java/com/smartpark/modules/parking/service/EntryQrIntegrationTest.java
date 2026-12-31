package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.*;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.*;
import com.smartpark.common.security.*;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class EntryQrIntegrationTest {
    static EmbeddedPostgres pg;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @Autowired MockMvc mvc;@Autowired ObjectMapper mapper;@Autowired JdbcTemplate jdbc;@Autowired PasswordEncoder encoder;
    @Autowired PlatformTransactionManager manager;@Autowired TenantAuthorizationService auth;
    UUID lot,other,driver,otherDriver,guard,otherGuard,vehicle,reservation,hold,gate,tariff;
    String driverToken,otherDriverToken,guardToken,otherGuardToken;
    Instant now;
    EntryQrService service;
    @BeforeEach void seed()throws Exception{
        now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();otherDriver=UUID.randomUUID();guard=UUID.randomUUID();otherGuard=UUID.randomUUID();
        vehicle=UUID.randomUUID();reservation=UUID.randomUUID();hold=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"QR "+lot,lot.toString(),other,"QR "+other,other.toString());
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',1,1)",lot);
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'ENTRY','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status) VALUES(?,?,'CAR',1,'PUBLISHED')",tariff,lot);
        driverToken=login(driver,"DRIVER",null,"GO");otherDriverToken=login(otherDriver,"DRIVER",null,"GO");
        guardToken=login(guard,"GUARD",lot,"PARTNER");otherGuardToken=login(otherGuard,"GUARD",other,"PARTNER");
        String bookedPlate="B"+vehicle.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,bookedPlate);
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CONFIRMED','CAR')",
                reservation,lot,driver,vehicle,Timestamp.from(now.minusSeconds(30)),Timestamp.from(now.plusSeconds(120)));
        jdbc.update("INSERT INTO capacity_holds(id,lot_id,vehicle_type,reservation_id,status,expires_at) VALUES(?,?,'CAR',?,'HELD',?)",hold,lot,reservation,Timestamp.from(now.plusSeconds(120)));
        service=new EntryQrService(jdbc,manager,auth,Clock.fixed(now,ZoneOffset.UTC));
    }
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    String login(UUID id,String role,UUID scope,String portal)throws Exception{
        String email=id+"@example.invalid";
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic QR actor',?)",id,email,"Q-"+id.toString().substring(0,12),encoder.encode("SyntheticQr9"));
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,?)",id,scope,role);
        var r=mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(mapper.writeValueAsString(Map.of("identifier",email,"password","SyntheticQr9","portal",portal)))).andExpect(status().isOk()).andReturn();
        return json(r).path("accessToken").asText();
    }
    JsonNode json(MvcResult r)throws Exception{return mapper.readTree(r.getResponse().getContentAsString());}
    String issuePath(){return "/api/v1/me/reservations/"+reservation+"/entry-qr";}
    String verifyPath(UUID scope){return "/api/v1/partner/lots/"+scope+"/entry-qr/verify";}
    MvcResult call(String path,String token,Map<String,?> body,int status)throws Exception{
        var req=post(path).header("Authorization","Bearer "+token);if(body!=null)req.contentType("application/json").content(mapper.writeValueAsString(body));
        return mvc.perform(req).andExpect(status().is(status)).andReturn();
    }
    void principal(UUID user,RoleName role,UUID scope){
        var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable action,ErrorCode code){
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));
    }

    @Test void actualHttpIssueVerifyHashOnlyNoConsumptionAndScope()throws Exception{
        call(issuePath(),otherDriverToken,null,404);
        var issued=call(issuePath(),driverToken,null,200);var data=json(issued);String raw=data.path("qrToken").asText();
        assertThat(raw).startsWith("SP-ENTRY-");assertThat(data.path("reservationId").asText()).isEqualTo(reservation.toString());
        assertThat(issued.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE token_hash=? AND used_at IS NULL",TokenHasher.sha256Hex(raw))).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE token_hash=?",raw)).isZero();
        var verify=call(verifyPath(lot),guardToken,Map.of("qrToken",raw),200);assertThat(json(verify).path("reservationId").asText()).isEqualTo(reservation.toString());
        assertThat(json(verify).has("qrToken")).isFalse();assertThat(json(verify).has("userId")).isFalse();
        call(verifyPath(lot),guardToken,Map.of("qrToken",raw),200);
        call(verifyPath(lot),otherGuardToken,Map.of("qrToken",raw),403);
        call(verifyPath(other),otherGuardToken,Map.of("qrToken",raw),422);
        call(verifyPath(lot),guardToken,Map.of("qrToken","SP-QR-"+TokenHasher.generateOpaqueToken()),422);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",reservation)).isZero();
        assertThat(data.path("previousInvalidated").asBoolean()).isFalse();
        var refreshed=json(call(issuePath(),driverToken,null,200));assertThat(refreshed.path("previousInvalidated").asBoolean()).isTrue();
        String fresh=refreshed.path("qrToken").asText();
        assertThat(fresh).isNotEqualTo(raw);
        call(verifyPath(lot),guardToken,Map.of("qrToken",raw),422);
        call(verifyPath(lot),guardToken,Map.of("qrToken",fresh),200);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL",reservation)).isEqualTo(1);
    }
    @Test void exactExpiryHoldCapAndCancelledOrEarlyFailClosed(){
        principal(driver,RoleName.DRIVER,null);
        jdbc.update("UPDATE reservations SET hold_until=? WHERE id=?",Timestamp.from(now.plusSeconds(10)),reservation);
        jdbc.update("UPDATE capacity_holds SET expires_at=? WHERE id=?",Timestamp.from(now.plusSeconds(10)),hold);
        var qr=service.issue(reservation);assertThat(qr.expiresAt()).isEqualTo(now.plusSeconds(10));assertThat(qr.expiresInSeconds()).isEqualTo(10);
        principal(guard,RoleName.GUARD,lot);
        var expired=new EntryQrService(jdbc,manager,auth,Clock.fixed(now.plusSeconds(10),ZoneOffset.UTC));
        reject(()->expired.verify(lot,qr.qrToken()),ErrorCode.QR_EXPIRED);
        jdbc.update("UPDATE reservations SET status='CANCELLED' WHERE id=?",reservation);
        reject(()->service.verify(lot,qr.qrToken()),ErrorCode.QR_INVALID);
        principal(driver,RoleName.DRIVER,null);reject(()->service.issue(reservation),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE reservations SET status='CONFIRMED',arrival_at=?,hold_until=? WHERE id=?",Timestamp.from(now.plusSeconds(5)),Timestamp.from(now.plusSeconds(20)),reservation);
        reject(()->service.issue(reservation),ErrorCode.VERSION_CONFLICT);
    }
    @Test void concurrentIssueAndVerifyRemainReadOnly()throws Exception{
        var pool=Executors.newFixedThreadPool(2);try{
            Callable<EntryQrService.Issued> issue=()->{principal(driver,RoleName.DRIVER,null);try{return service.issue(reservation);}finally{clear();}};
            var a=pool.submit(issue);var b=pool.submit(issue);var first=a.get(10,TimeUnit.SECONDS);var second=b.get(10,TimeUnit.SECONDS);
            assertThat(first.qrToken()).isNotEqualTo(second.qrToken());
            String currentHash=jdbc.queryForObject("SELECT token_hash FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL",String.class,reservation);
            String current=currentHash.equals(TokenHasher.sha256Hex(first.qrToken()))?first.qrToken():second.qrToken();
            String old=current.equals(first.qrToken())?second.qrToken():first.qrToken();
            principal(guard,RoleName.GUARD,lot);reject(()->service.verify(lot,old),ErrorCode.QR_INVALID);
            Callable<EntryQrService.Verified> verify=()->{principal(guard,RoleName.GUARD,lot);try{return service.verify(lot,current);}finally{clear();}};
            var x=pool.submit(verify);var y=pool.submit(verify);assertThat(x.get(10,TimeUnit.SECONDS).reservationId()).isEqualTo(reservation);assertThat(y.get(10,TimeUnit.SECONDS).reservationId()).isEqualTo(reservation);
            assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL",reservation)).isEqualTo(1);
        }finally{pool.shutdownNow();}
    }
    @Test void transactionBoundConsumptionRequiresConfirmedExactSessionAndRollsBack(){
        principal(driver,RoleName.DRIVER,null);var first=service.issue(reservation);var second=service.issue(reservation);
        principal(guard,RoleName.GUARD,lot);
        reject(()->service.verify(lot,first.qrToken()),ErrorCode.QR_INVALID);
        assertThatThrownBy(()->service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.CAR,"30A-12345")).isInstanceOf(IllegalStateException.class);
        var tx=new TransactionTemplate(manager);
        reject(()->tx.executeWithoutResult(st->service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.MOTORBIKE,"30A-12345")),ErrorCode.VERSION_CONFLICT);
        assertThatThrownBy(()->tx.executeWithoutResult(st->{
            var locked=service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.CAR,"30A-12345");
            service.consumeAfterConfirmedEntry(locked,UUID.randomUUID());
        })).isInstanceOf(ApiException.class);
        assertThatThrownBy(()->tx.executeWithoutResult(st->{
            var locked=service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.CAR,"30A-12345");
            UUID session=syntheticConfirmed(locked,"30A12345");service.consumeAfterConfirmedEntry(locked,session);
            throw new IllegalStateException("Synthetic transaction rollback");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",reservation)).isZero();
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='HELD'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL AND revoked_at IS NULL",reservation)).isEqualTo(1);
        UUID borrowed=UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",borrowed,otherDriver,"30A12345");
        reject(()->tx.executeWithoutResult(st->{
            var locked=service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.CAR,"30A-12345");
            UUID id=syntheticConfirmed(locked,"30A12345");
            jdbc.update("UPDATE parking_sessions SET vehicle_id=? WHERE id=?",borrowed,id);
            service.consumeAfterConfirmedEntry(locked,id);
        }),ErrorCode.VERSION_CONFLICT);
        UUID session=tx.execute(st->{
            var locked=service.lockForPhysicalEntry(lot,second.qrToken(),VehicleType.CAR,"30A-12345");
            UUID id=syntheticConfirmed(locked,"30A12345");service.consumeAfterConfirmedEntry(locked,id);return id;
        });
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE used_session_id=? AND used_at IS NOT NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND user_id=? AND plate_normalized='30A12345' AND vehicle_id IS NULL",session,driver)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='CONSUMED'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM reservations WHERE id=? AND status='CHECKED_IN'",reservation)).isEqualTo(1);
        reject(()->service.verify(lot,first.qrToken()),ErrorCode.QR_INVALID);
        reject(()->service.verify(lot,second.qrToken()),ErrorCode.QR_INVALID);
    }
    @Test void sameCurrentEntryTokenRaceOnlyOneSyntheticConversion()throws Exception{
        principal(driver,RoleName.DRIVER,null);var first=service.issue(reservation);var second=service.issue(reservation);
        String actual="A"+reservation.toString().replace("-","").substring(0,9).toUpperCase(Locale.ROOT);
        var tx=new TransactionTemplate(manager);var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try{
            var results=new ArrayList<Future<Boolean>>();
            for(String raw:List.of(second.qrToken(),second.qrToken()))results.add(pool.submit(()->{
                principal(guard,RoleName.GUARD,lot);
                try{
                    start.await();
                    tx.executeWithoutResult(st->{var locked=service.lockForPhysicalEntry(lot,raw,VehicleType.CAR,actual);
                        UUID id=syntheticConfirmed(locked,actual);service.consumeAfterConfirmedEntry(locked,id);});
                    return true;
                }catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.QR_INVALID);return false;}
                finally{clear();}
            }));
            start.countDown();assertThat(List.of(results.get(0).get(10,TimeUnit.SECONDS),results.get(1).get(10,TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        }finally{pool.shutdownNow();}
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=? AND status='ACTIVE'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NOT NULL",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='CONSUMED'",hold)).isEqualTo(1);
    }

    @Test void guestAndMismatchedHoldNeverIssueOrVerify(){
        principal(driver,RoleName.GUEST,null);reject(()->service.issue(reservation),ErrorCode.FORBIDDEN);
        principal(driver,RoleName.DRIVER,null);var qr=service.issue(reservation);
        jdbc.update("UPDATE capacity_holds SET vehicle_type='MOTORBIKE' WHERE id=?",hold);
        reject(()->service.issue(reservation),ErrorCode.VERSION_CONFLICT);
        principal(guard,RoleName.GUARD,lot);reject(()->service.verify(lot,qr.qrToken()),ErrorCode.QR_INVALID);
    }
    UUID syntheticConfirmed(EntryQrService.LockedEntry locked,String plate){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,vehicle_type,status) VALUES(?,?,?,?,?,?,?,'CAR','ACTIVE')",
                id,lot,locked.userId(),plate,gate,tariff,reservation);
        jdbc.update("UPDATE reservations SET status='CHECKED_IN' WHERE id=?",reservation);
        jdbc.update("UPDATE capacity_holds SET status='CONSUMED',consumed_at=? WHERE id=?",Timestamp.from(now),hold);
        return id;
    }
    @Test void bookedConfirmRouteAbsentByDefault()throws Exception{
        var issued=json(call(issuePath(),driverToken,null,200));
        call("/api/v1/partner/lots/"+lot+"/booked-entry/confirm",guardToken,Map.of("entryQr",issued.path("qrToken").asText(),
                "gateId",gate,"actualPlate","30A12345","actualVehicleType","CAR","physicalConfirmed",true,"evidenceState","MISSING_MANUAL","missingEvidenceReason","No camera"),404);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",reservation)).isZero();
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL",reservation)).isEqualTo(1);
    }
}