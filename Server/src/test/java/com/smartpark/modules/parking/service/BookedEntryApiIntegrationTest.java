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

@SpringBootTest(properties="smartpark.parking.booked-entry.enabled=true")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class BookedEntryApiIntegrationTest {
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
    String raw,actualPlate; UUID borrowed,otherGate,wallet;
    @BeforeEach void seed()throws Exception{
        now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();otherDriver=UUID.randomUUID();guard=UUID.randomUUID();otherGuard=UUID.randomUUID();
        vehicle=UUID.randomUUID();reservation=UUID.randomUUID();hold=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"QR "+lot,lot.toString(),other,"QR "+other,other.toString());
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',1,1)",lot);
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'ENTRY','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",tariff,lot,Timestamp.from(now.minusSeconds(60)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",tariff);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'MANUAL_ENTRY',true),(?,'QR_SCAN',true),(?,'PHOTO_CAPTURE',true)",lot,lot,lot);
        otherGate=UUID.randomUUID();jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,? ,'ENTRY','ENTRY')",otherGate,other);
        driverToken=login(driver,"DRIVER",null,"GO");otherDriverToken=login(otherDriver,"DRIVER",null,"GO");
        guardToken=login(guard,"GUARD",lot,"PARTNER");otherGuardToken=login(otherGuard,"GUARD",other,"PARTNER");
        String bookedPlate="B"+vehicle.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,bookedPlate);
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CONFIRMED','CAR')",
                reservation,lot,driver,vehicle,Timestamp.from(now.minusSeconds(30)),Timestamp.from(now.plusSeconds(120)));
        jdbc.update("INSERT INTO capacity_holds(id,lot_id,vehicle_type,reservation_id,status,expires_at) VALUES(?,?,'CAR',?,'HELD',?)",hold,lot,reservation,Timestamp.from(now.plusSeconds(120)));
        borrowed=UUID.randomUUID();actualPlate="A"+borrowed.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",borrowed,otherDriver,actualPlate);
        wallet=UUID.randomUUID();jdbc.update("INSERT INTO wallets(id,user_id,main_balance) VALUES(?,?,100000)",wallet,driver);
        raw=json(call(issuePath(),driverToken,null,200)).path("qrToken").asText();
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

    String confirmPath(UUID scope){return "/api/v1/partner/lots/"+scope+"/booked-entry/confirm";}
    Map<String,Object> command(){return new HashMap<>(Map.of("entryQr",raw,"gateId",gate,"actualPlate",actualPlate,"actualVehicleType","CAR","physicalConfirmed",true,"evidenceState","PENDING_UPLOAD"));}
    JsonNode confirm(UUID scope,String token,Map<String,?> body,int expected)throws Exception{
        var result=call(confirmPath(scope),token,body,expected);assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");return json(result);
    }
    void untouched(){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE reservation_id=?",reservation)).isZero();
        assertThat(count("SELECT count(*) FROM reservations WHERE id=? AND status='CONFIRMED'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='HELD'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NULL",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
    }
    void committed(UUID session,String evidence){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND lot_id=? AND user_id=? AND reservation_id=? AND vehicle_id IS NULL AND plate_normalized=? AND status='ACTIVE' AND pricing_status='PENDING_CALCULATION' AND paid_at IS NULL AND exit_at IS NULL",session,lot,driver,reservation,actualPlate)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM reservations WHERE id=? AND status='CHECKED_IN'",reservation)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='CONSUMED'",hold)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM entry_qr_tokens WHERE reservation_id=? AND used_at IS NOT NULL AND used_session_id=?",reservation,session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND actor_id=? AND action='BOOKED_ENTRY_CONFIRMED' AND after_data->>'evidenceState'=?",session,guard,evidence)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE session_id=?",session)).isZero();
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
    }
    @Test void borrowedSameClassFinalStaffPlateWinsAndEvidenceNotYetSaved()throws Exception{
        var verified=call(verifyPath(lot),guardToken,Map.of("qrToken",raw),200);assertThat(json(verified).path("reservationId").asText()).isEqualTo(reservation.toString());untouched();
        var body=command();body.put("actualPlate",actualPlate.toLowerCase(Locale.ROOT).substring(0,5)+"-"+actualPlate.substring(5));
        body.put("ocrPlate","WRONG999");body.put("bookedPlate","WRONG888");
        var result=confirm(lot,guardToken,body,201);UUID session=UUID.fromString(result.path("sessionId").asText());
        assertThat(result.path("reservationId").asText()).isEqualTo(reservation.toString());assertThat(result.path("tariffId").asText()).isEqualTo(tariff.toString());
        assertThat(result.path("tariffVersion").asInt()).isEqualTo(1);assertThat(result.path("pricingStatus").asText()).isEqualTo("PENDING_CALCULATION");
        assertThat(result.path("evidenceState").asText()).isEqualTo("PENDING_UPLOAD");assertThat(result.has("totalFee")).isFalse();assertThat(result.has("qrToken")).isFalse();
        committed(session,"PENDING_UPLOAD");confirm(lot,guardToken,command(),422);
        // Public legacy payment and exit still reject pending pricing.
        call("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/pay",guardToken,Map.of("exitPlate",actualPlate),409);
        call("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/exit",guardToken,Map.of("exitPlate",actualPlate),409);
        committed(session,"PENDING_UPLOAD");
    }
    @Test void wrongPortalLotGatePurposeClassAndConfirmationRejectWithoutConsumption()throws Exception{
        mvc.perform(post(confirmPath(lot)).contentType("application/json").content(mapper.writeValueAsString(command()))).andExpect(status().isUnauthorized());
        call(confirmPath(lot),driverToken,command(),403);call(confirmPath(lot),otherGuardToken,command(),403);
        call(confirmPath(other),otherGuardToken,command(),422);
        var wrongGate=command();wrongGate.put("gateId",otherGate);confirm(lot,guardToken,wrongGate,422);
        var wrongPurpose=command();wrongPurpose.put("entryQr","SP-QR-"+TokenHasher.generateOpaqueToken());confirm(lot,guardToken,wrongPurpose,422);
        var wrongClass=command();wrongClass.put("actualVehicleType","MOTORBIKE");confirm(lot,guardToken,wrongClass,409);
        for(Object value:List.of(false,"true",1)){
            var notPhysical=command();notPhysical.put("physicalConfirmed",value);confirm(lot,guardToken,notPhysical,422);
        }
        var absent=command();absent.remove("physicalConfirmed");confirm(lot,guardToken,absent,422);untouched();
    }
    @Test void expiredQrAndMissingCapabilityNeverConsume()throws Exception{
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='QR_SCAN'",lot);confirm(lot,guardToken,command(),409);untouched();
        jdbc.update("UPDATE lot_capabilities SET enabled=true WHERE lot_id=? AND capability='QR_SCAN'",lot);
        jdbc.update("UPDATE entry_qr_tokens SET issued_at=?,expires_at=? WHERE reservation_id=?",Timestamp.from(now.minusSeconds(60)),Timestamp.from(now.minusSeconds(1)),reservation);
        var result=confirm(lot,guardToken,command(),422);assertThat(result.path("code").asText()).isEqualTo("QR_EXPIRED");untouched();
    }
    @Test void householdNoCameraExplicitManualReasonOnly()throws Exception{
        jdbc.update("UPDATE lots SET lot_type='HOUSEHOLD',operating_mode='MANUAL',ui_preset='LITE' WHERE id=?",lot);
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        confirm(lot,guardToken,command(),409);var manual=command();manual.put("evidenceState","MISSING_MANUAL");confirm(lot,guardToken,manual,422);
        manual.put("missingEvidenceReason","No installed camera; operator verified vehicle");var result=confirm(lot,guardToken,manual,201);
        UUID session=UUID.fromString(result.path("sessionId").asText());assertThat(result.path("evidenceState").asText()).isEqualTo("MISSING_MANUAL");committed(session,"MISSING_MANUAL");
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND reason=?",session,manual.get("missingEvidenceReason"))).isEqualTo(1);
    }
    @Test void concurrentDuplicateHttpOnlyOneAdmissionAndNoCharge()throws Exception{
        var pool=Executors.newFixedThreadPool(2);var start=new CountDownLatch(1);
        try{
            Callable<MvcResult> task=()->{start.await();return mvc.perform(post(confirmPath(lot)).header("Authorization","Bearer "+guardToken)
                    .contentType("application/json").content(mapper.writeValueAsString(command()))).andReturn();};
            var a=pool.submit(task);var b=pool.submit(task);start.countDown();var x=a.get(15,TimeUnit.SECONDS);var y=b.get(15,TimeUnit.SECONDS);
            assertThat(List.of(x.getResponse().getStatus(),y.getResponse().getStatus())).contains(201);assertThat(List.of(x.getResponse().getStatus(),y.getResponse().getStatus()).stream().filter(v->v==201).count()).isEqualTo(1);
            var loser=x.getResponse().getStatus()==201?y:x;assertThat(loser.getResponse().getStatus()).isIn(409,422);
            var winner=x.getResponse().getStatus()==201?x:y;UUID session=UUID.fromString(json(winner).path("sessionId").asText());committed(session,"PENDING_UPLOAD");
        }finally{pool.shutdownNow();}
    }
    @Test void rejectNumericVehicleType()throws Exception{
        var malformed=command();malformed.put("actualVehicleType",1);confirm(lot,guardToken,malformed,422);untouched();
    }
    @Test void rejectNumericEvidence()throws Exception{
        var malformed=command();malformed.put("evidenceState",0);confirm(lot,guardToken,malformed,422);untouched();
    }
    @Test void rejectNumericPlate()throws Exception{
        var malformed=command();malformed.put("actualPlate",1234567);confirm(lot,guardToken,malformed,422);untouched();
    }
    @Test void rejectOtherMalformedWireFieldsAndCanonicalUuid()throws Exception{
        for(String field:List.of("entryQr","gateId","actualPlate","actualVehicleType","physicalConfirmed","evidenceState")){
            var malformed=command();malformed.put(field,null);assertThat(confirm(lot,guardToken,malformed,422).path("code").asText()).isEqualTo("VALIDATION_ERROR");
        }
        for(var field:Map.<String,Object>of("entryQr",123456789,"gateId","1-1-1-1-1","actualPlate",List.of("30A12345"),"actualVehicleType","car","evidenceState","pending_upload").entrySet()){
            var malformed=command();malformed.put(field.getKey(),field.getValue());assertThat(confirm(lot,guardToken,malformed,422).path("code").asText()).isEqualTo("VALIDATION_ERROR");
        }
        var reason=command();reason.put("evidenceState","MISSING_MANUAL");reason.put("missingEvidenceReason",12345);
        assertThat(confirm(lot,guardToken,reason,422).path("code").asText()).isEqualTo("VALIDATION_ERROR");untouched();
    }
    @Test void optionalNullReasonStillAcceptedForPendingUpload()throws Exception{
        var body=command();body.put("missingEvidenceReason",null);var result=confirm(lot,guardToken,body,201);
        committed(UUID.fromString(result.path("sessionId").asText()),"PENDING_UPLOAD");
    }
}