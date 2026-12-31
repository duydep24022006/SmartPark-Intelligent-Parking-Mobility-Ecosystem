package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Real authorized HTTP responses, including exact null/zero distinction.
 * Fixtures represent database pricing states only; no actual payment flow.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SessionPricingDtoIntegrationTest {
    static EmbeddedPostgres pg;
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @Autowired JdbcTemplate jdbc;@Autowired MockMvc mvc;@Autowired ObjectMapper mapper;@Autowired PasswordEncoder encoder;
    UUID lot,other,driver,foreign,guard,otherGuard,gate,otherGate,tariff,zeroTariff,otherTariff,pending,legacyPositive,legacyZero,finalZero,foreignSession,otherLotSession;
    String driverToken,foreignToken,guardToken,otherGuardToken;Instant now;
    @BeforeEach void seed()throws Exception{
        now=Instant.now().truncatedTo(java.time.temporal.ChronoUnit.MICROS);
        lot=UUID.randomUUID();other=UUID.randomUUID();driver=UUID.randomUUID();foreign=UUID.randomUUID();guard=UUID.randomUUID();otherGuard=UUID.randomUUID();
        gate=UUID.randomUUID();otherGate=UUID.randomUUID();tariff=UUID.randomUUID();zeroTariff=UUID.randomUUID();otherTariff=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",lot,"Price "+lot,"Synthetic",other,"Price "+other,"Synthetic");
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY'),(?,?,'IN','ENTRY')",gate,lot,otherGate,other);
        driverToken=login(driver,"DRIVER",null,"GO");foreignToken=login(foreign,"DRIVER",null,"GO");
        guardToken=login(guard,"GUARD",lot,"PARTNER");otherGuardToken=login(otherGuard,"GUARD",other,"PARTNER");
        jdbc.update("INSERT INTO wallets(user_id,main_balance) VALUES(?,100000),(?,100000)",driver,foreign);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from,effective_to) VALUES(?,?,'CAR',1,'PUBLISHED',?,?)",tariff,lot,Timestamp.from(now.minusSeconds(7200)),Timestamp.from(now.minusSeconds(3600)));
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',2,'PUBLISHED',?),(?,?,'CAR',1,'PUBLISHED',?)",zeroTariff,lot,Timestamp.from(now.minusSeconds(3600)),otherTariff,other,Timestamp.from(now.minusSeconds(7200)));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234),(?,'ELAPSED_BLOCK',30,0),(?,'ELAPSED_BLOCK',30,1234)",tariff,zeroTariff,otherTariff);
        pending=booked("PENDING_CALCULATION",driver,tariff,1,now.minusSeconds(5400));
        finalZero=booked("FINALIZED",driver,zeroTariff,2,now.minusSeconds(1800));
        legacyPositive=legacy(driver,lot,gate,tariff,2468);legacyZero=legacy(driver,lot,gate,tariff,0);
        foreignSession=legacy(foreign,lot,gate,tariff,6000);otherLotSession=legacy(driver,other,otherGate,otherTariff,5000);
    }
    String login(UUID id,String role,UUID scope,String portal)throws Exception{
        String email=id+"@example.invalid";
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic price actor',?)",id,email,"P-"+id.toString().substring(0,12),encoder.encode("SyntheticPrice9"));
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,?)",id,scope,role);
        var r=mvc.perform(post("/api/v1/auth/login").contentType("application/json").content(mapper.writeValueAsString(Map.of("identifier",email,"password","SyntheticPrice9","portal",portal)))).andExpect(status().isOk()).andReturn();
        return mapper.readTree(r.getResponse().getContentAsString()).path("accessToken").asText();
    }
    String plate(UUID id){return "P"+id.toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);}
    UUID legacy(UUID user,UUID scope,UUID gateId,UUID tariffId,long fee){
        UUID id=UUID.randomUUID();jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,status,entry_at,base_fee,total_fee,vehicle_type)
                VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,'CAR')
                """,id,scope,user,plate(id),gateId,tariffId,Timestamp.from(now.minusSeconds(300)),fee,fee);return id;
    }
    UUID booked(String pricing,UUID user,UUID tariffId,int version,Instant at){
        UUID id=UUID.randomUUID(),vehicle=UUID.randomUUID(),reservation=UUID.randomUUID();boolean finalized=pricing.equals("FINALIZED");
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,user,plate(id));
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CHECKED_IN','CAR')",reservation,lot,user,vehicle,Timestamp.from(at),Timestamp.from(at.plusSeconds(120)));
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,vehicle_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,status,entry_at,paid_at,
                    base_fee,total_fee,vehicle_type,pricing_status,pricing_tariff_version,pricing_finalized_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,0,0,'CAR',?,?,?)
                """,id,lot,user,vehicle,plate(id),gate,tariffId,reservation,finalized?"PAID":"ACTIVE",Timestamp.from(at),finalized?Timestamp.from(at.plusSeconds(60)):null,
                pricing,version,finalized?Timestamp.from(at.plusSeconds(60)):null);return id;
    }
    JsonNode getJson(String path,String token)throws Exception{
        var r=mvc.perform(get(path).header("Authorization","Bearer "+token)).andExpect(status().isOk()).andReturn();return mapper.readTree(r.getResponse().getContentAsString());
    }
    String list(UUID id){return "/api/v1/partner/lots/"+id+"/sessions";}
    JsonNode find(JsonNode sessions,UUID id){for(JsonNode row:sessions)if(row.path("id").asText().equals(id.toString()))return row;return null;}
    void price(JsonNode sessions,UUID id,String pricing,Long fee){
        JsonNode row=find(sessions,id);assertThat(row).isNotNull();assertThat(row.path("pricingStatus").asText()).isEqualTo(pricing);assertThat(row.has("totalFee")).isTrue();
        if(fee==null)assertThat(row.get("totalFee").isNull()).isTrue();else{assertThat(row.get("totalFee").isIntegralNumber()).isTrue();assertThat(row.get("totalFee").asLong()).isEqualTo(fee);}
    }
    void prices(JsonNode list){
        price(list,pending,"PENDING_CALCULATION",null);assertThat(find(list,pending).path("status").asText()).isEqualTo("ACTIVE");
        price(list,legacyPositive,"LEGACY",2468L);price(list,legacyZero,"LEGACY",0L);
        price(list,finalZero,"FINALIZED",0L);assertThat(find(list,finalZero).path("status").asText()).isEqualTo("PAID");
    }
    @Test void partnerLotScopedListHasExplicitNullVersusRealNumericZero()throws Exception{
        JsonNode list=getJson(list(lot),guardToken);prices(list);price(list,foreignSession,"LEGACY",6000L);assertThat(find(list,otherLotSession)).isNull();
        mvc.perform(get(list(lot)).header("Authorization","Bearer "+otherGuardToken)).andExpect(status().isForbidden());
        mvc.perform(get(list(lot)).header("Authorization","Bearer "+driverToken)).andExpect(status().isForbidden());
        mvc.perform(get(list(lot))).andExpect(status().isUnauthorized());
    }
    @Test void goOwnDashboardHasExplicitNullVersusRealNumericZero()throws Exception{
        JsonNode own=getJson("/api/v1/me/dashboard",driverToken).path("sessions");prices(own);price(own,otherLotSession,"LEGACY",5000L);assertThat(find(own,foreignSession)).isNull();
        JsonNode foreignList=getJson("/api/v1/me/dashboard",foreignToken).path("sessions");price(foreignList,foreignSession,"LEGACY",6000L);assertThat(find(foreignList,pending)).isNull();
        mvc.perform(get("/api/v1/me/dashboard").header("Authorization","Bearer "+guardToken)).andExpect(status().isForbidden());
    }
    @Test void pendingPaymentAndExitStillFailClosedAndKeepState()throws Exception{
        mvc.perform(post("/api/v1/me/sessions/"+pending+"/pay").header("Authorization","Bearer "+driverToken).header("Idempotency-Key","synthetic-pending")).andExpect(status().isConflict());
        for(String operation:List.of("pay","exit"))mvc.perform(post(list(lot)+"/"+pending+"/"+operation).header("Authorization","Bearer "+guardToken)
                .contentType("application/json").content(mapper.writeValueAsString(Map.of("exitPlate",plate(pending))))).andExpect(status().isConflict());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='PENDING_CALCULATION' AND status='ACTIVE' AND total_fee=0 AND paid_at IS NULL AND exit_at IS NULL",Integer.class,pending)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM payments WHERE session_id=?",Integer.class,pending)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id WHERE w.user_id=?",Integer.class,driver)).isZero();
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE user_id=?",Long.class,driver)).isEqualTo(100000L);
    }
}