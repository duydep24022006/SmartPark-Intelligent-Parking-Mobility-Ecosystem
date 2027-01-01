package com.smartpark.modules.wallet.service;

import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.Timestamp;
import java.time.*;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest @AutoConfigureMockMvc @ActiveProfiles("test")
class GoStatisticsIntegrationTest {
    private static final Instant NOW=Instant.parse("2026-12-28T18:30:00Z");
    private static final Instant START=Instant.parse("2026-12-22T17:00:00Z");
    private static final String PATH="/api/v1/me/statistics";
    static EmbeddedPostgres pg;
    @BeforeAll static void start() throws Exception { pg=EmbeddedPostgres.builder().start(); }
    @AfterAll static void stop() throws Exception { if(pg!=null)pg.close(); }
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");
        r.add("spring.datasource.password",()->"postgres");
        r.add("smartpark.seed.enabled",()->"false");
    }
    @TestConfiguration static class FixedClock {
        @Bean @Primary Clock statisticsClock(){return Clock.fixed(NOW,ZoneOffset.UTC);}
    }
    @Autowired JdbcTemplate jdbc;
    @Autowired MockMvc mvc;
    UUID user,other,lot,gate,tariff;
    @BeforeEach void seed(){
        user=user();other=user();lot=UUID.randomUUID();gate=UUID.randomUUID();tariff=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0)",lot,"Synthetic "+lot,"Synthetic");
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'ENTRY','ENTRY')",gate,lot);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",tariff,lot,Timestamp.from(START.minusSeconds(86400)));
    }
    UUID user(){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,?,?)",id,id+"@example.invalid","G-"+id.toString().substring(0,12),"Synthetic statistics",UUID.randomUUID().toString());
        return id;
    }
    UUID vehicle(UUID user){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",id,user,id.toString().replace("-","").substring(0,16));
        return id;
    }
    void booking(UUID owner,String status,Instant created){
        jdbc.update("INSERT INTO reservations(lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type,created_at) VALUES(?,?,?,?,?,?,'CAR',?)",
                lot,owner,vehicle(owner),Timestamp.from(NOW.minusSeconds(3600)),Timestamp.from(NOW.minusSeconds(1800)),status,Timestamp.from(created));
    }
    UUID session(UUID owner,String status,Instant entry,Instant exit){
        UUID id=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,status,vehicle_type,entry_at,exit_at)
                VALUES(?,?,?,?,?,?,?,'CAR',?,?)
                """,id,lot,owner,id.toString().replace("-","").substring(0,16),gate,tariff,status,Timestamp.from(entry),exit==null?null:Timestamp.from(exit));
        return id;
    }
    UUID wallet(UUID owner){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO wallets(id,user_id) VALUES(?,?)",id,owner);return id;
    }
    void ledger(UUID wallet,String type,String balance,long delta,Instant at,UUID payment,UUID refund){
        jdbc.update("""
                INSERT INTO wallet_transactions(wallet_id,type,balance_type,delta,balance_after,entry_key,created_at,payment_id,refund_id)
                VALUES(?,?,?,?,0,?,?,?,?)
                """,wallet,type,balance,delta,UUID.randomUUID().toString(),Timestamp.from(at),payment,refund);
    }
    UsernamePasswordAuthenticationToken auth(UUID owner,PortalType portal,RoleName role){
        var p=new SmartParkPrincipal(owner,"SYNTHETIC",portal,UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,null)));
        return new UsernamePasswordAuthenticationToken(p,null,List.of());
    }
    org.springframework.test.web.servlet.ResultActions read(UUID owner,String period)throws Exception{
        return mvc.perform(get(PATH).param("period",period).with(authentication(auth(owner,PortalType.GO,RoleName.DRIVER))))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"));
    }
    @Test void emptyNoWalletVersusRealWalletAndAuthorization()throws Exception{
        read(user,"7D").andExpect(content().json("""
                {"period":"7D","from":"2026-12-22T17:00:00Z","checkedAt":"2026-12-28T18:30:00Z",
                "recordedEntries":0,"completedExits":0,"reservations":{"pending":0,"confirmed":0,"checkedIn":0,"cancelled":0,"expired":0,"noShow":0},"wallet":null}
                """,true));
        wallet(user);
        read(user,"7D").andExpect(jsonPath("$.wallet.mainInVnd").value("0")).andExpect(jsonPath("$.wallet.creditDecreaseVnd").value("0"));
        mvc.perform(get(PATH).param("period","7D")).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH).param("period","7D").with(authentication(auth(other,PortalType.CONTROL,RoleName.SYS_ADMIN)))).andExpect(status().isForbidden());
        for(String wrong:List.of("1D","7d","90D,7D",""))mvc.perform(get(PATH).param("period",wrong)
                .with(authentication(auth(user,PortalType.GO,RoleName.DRIVER)))).andExpect(status().isUnprocessableEntity());
    }
    @Test void fullWindowOwnerAndDifferentEntryExitDatesNoDashboardLimit()throws Exception{
        for(int i=0;i<25;i++)session(user,"COMPLETED",START.plusSeconds(i),START.plusSeconds(3600+i));
        session(user,"COMPLETED",START.minusSeconds(1),START.plusSeconds(1));
        session(user,"ACTIVE",START,null);
        session(user,"ACTIVE",NOW,null);
        session(user,"CANCELLED",START,null);
        session(user,"EXCEPTION",START,null);
        session(user,"COMPLETED",START,START.minusSeconds(1));
        session(other,"COMPLETED",START,START.plusSeconds(60));
        read(user,"7D").andExpect(jsonPath("$.recordedEntries").value(26)).andExpect(jsonPath("$.completedExits").value(26));
        read(user,"30D").andExpect(jsonPath("$.recordedEntries").value(27));
        read(user,"90D").andExpect(jsonPath("$.recordedEntries").value(27));
        read(other,"7D").andExpect(jsonPath("$.recordedEntries").value(1));
    }
    @Test void bookingsByCreatedDateAndEffectiveStatusNeverMutates()throws Exception{
        for(String state:List.of("PENDING","CONFIRMED","CHECKED_IN","CANCELLED","EXPIRED","NO_SHOW"))booking(user,state,START);
        booking(user,"CONFIRMED",START.minusSeconds(1));booking(user,"CONFIRMED",NOW);booking(other,"CONFIRMED",START);
        read(user,"7D").andExpect(content().json("""
                {"reservations":{"pending":1,"confirmed":0,"checkedIn":1,"cancelled":1,"expired":2,"noShow":1}}
                """));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM reservations WHERE user_id=? AND status='CONFIRMED'",Integer.class,user)).isEqualTo(3);
    }
    @Test void overdueConfirmedIsExpiredAtExactDeadlineWithoutWritingOrCrossingUserScope()throws Exception{
        // Stored status remains CONFIRMED before customer accesses the dashboard.
        // Deliberately use PostgreSQL's microsecond precision at the exact cutoff.
        for (long micros : new long[]{-1, 0, 1}) {
            Instant deadline=NOW.plus(micros,java.time.temporal.ChronoUnit.MICROS);
            jdbc.update("""
                    INSERT INTO reservations(lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type,created_at)
                    VALUES(?,?,?,?,?,'CONFIRMED','CAR',?)
                    """,lot,user,vehicle(user),Timestamp.from(deadline.minusSeconds(1800)),Timestamp.from(deadline),Timestamp.from(START));
        }
        booking(user,"CHECKED_IN",START);
        booking(other,"CONFIRMED",START);
        var before=jdbc.queryForList("""
                SELECT id,status,xmin::text AS row_version FROM reservations
                WHERE user_id IN (?,?) ORDER BY id
                """,user,other);
        for (int i=0;i<2;i++) {
            read(user,"7D").andExpect(content().json("""
                    {"reservations":{"pending":0,"confirmed":1,"checkedIn":1,"cancelled":0,"expired":2,"noShow":0}}
                    """));
            read(other,"7D").andExpect(content().json("""
                    {"reservations":{"pending":0,"confirmed":0,"checkedIn":0,"cancelled":0,"expired":1,"noShow":0}}
                    """));
        }
        assertThat(jdbc.queryForList("""
                SELECT id,status,xmin::text AS row_version FROM reservations
                WHERE user_id IN (?,?) ORDER BY id
                """,user,other)).isEqualTo(before);
    }

    @Test void exactLedgerMovementRefundAndRepayNotDoubleCountedOrRounded()throws Exception{
        UUID w=wallet(user),foreign=wallet(other);
        UUID payment=UUID.randomUUID(),refund=UUID.randomUUID();
        jdbc.update("INSERT INTO payments(id,lot_id,user_id,purpose,amount,provider,auth_method,status,idempotency_key,paid_at) VALUES(?,?,?,'PARKING_FEE',100,'WALLET','PIN','PARTIALLY_REFUNDED',?,?)",
                payment,lot,user,UUID.randomUUID().toString(),Timestamp.from(START));
        jdbc.update("INSERT INTO refunds(id,payment_id,amount,method,reason,status,requested_by,processed_at,request_key) VALUES(?,?,20,'WALLET','Synthetic','COMPLETED',?,?,?)",
                refund,payment,user,Timestamp.from(START),UUID.randomUUID());
        ledger(w,"PARKING_FEE","MAIN",-60,START,payment,null);
        ledger(w,"PARKING_FEE","BONUS",-40,START,payment,null);
        ledger(w,"REFUND","MAIN",20,START,payment,refund);
        ledger(w,"TOPUP","MAIN",100,START,null,null);
        ledger(w,"PROMO","BONUS",10,START,null,null);
        ledger(w,"POSTPAID_CHARGE","CREDIT",50,START,null,null);
        ledger(w,"POSTPAID_REPAY","MAIN",-30,START,null,null);
        ledger(w,"POSTPAID_REPAY","CREDIT",-30,START,null,null);
        ledger(w,"ADJUSTMENT","MAIN",Long.MAX_VALUE,START,null,null);
        ledger(w,"ADJUSTMENT","BONUS",Long.MIN_VALUE,START,null,null);
        ledger(w,"TOPUP","MAIN",999,START.minusSeconds(1),null,null);
        ledger(w,"TOPUP","MAIN",999,NOW,null,null);
        ledger(foreign,"TOPUP","MAIN",999,START,null,null);
        read(user,"7D").andExpect(content().json("""
                {"wallet":{"mainInVnd":"9223372036854775927","mainOutVnd":"90","bonusInVnd":"10",
                "bonusOutVnd":"9223372036854775848","creditIncreaseVnd":"50","creditDecreaseVnd":"30"}}
                """));
        read(other,"7D").andExpect(jsonPath("$.wallet.mainInVnd").value("999"));
    }
}
