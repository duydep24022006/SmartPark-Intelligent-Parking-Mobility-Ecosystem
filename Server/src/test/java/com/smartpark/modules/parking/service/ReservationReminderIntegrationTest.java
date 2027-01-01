package com.smartpark.modules.parking.service;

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
class ReservationReminderIntegrationTest {
    private static final Instant NOW = Instant.parse("2026-12-28T01:00:00Z");
    private static final String PATH = "/api/v1/me/reservation-reminders";
    static EmbeddedPostgres pg;
    @BeforeAll static void start() throws Exception { pg = EmbeddedPostgres.builder().start(); }
    @AfterAll static void stop() throws Exception { if (pg != null) pg.close(); }
    @DynamicPropertySource static void db(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> pg.getJdbcUrl("postgres", "postgres"));
        r.add("spring.datasource.username", () -> "postgres");
        r.add("spring.datasource.password", () -> "postgres");
        r.add("smartpark.seed.enabled", () -> "false");
    }
    @TestConfiguration static class FixedClock {
        @Bean @Primary Clock reminderClock() { return Clock.fixed(NOW, ZoneOffset.UTC); }
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    UUID owner, other, lot, otherLot;
    @BeforeEach void setup() {
        owner=user();other=user();lot=lot("ACTIVE");otherLot=lot("ACTIVE");
    }
    UUID user() {
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,?,?)",
                id,id+"@example.invalid","R-"+id.toString().substring(0,12),"Synthetic driver",UUID.randomUUID().toString());
        return id;
    }
    UUID lot(String status) {
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude,status) VALUES(?,?,?,0,0,?)",
                id,"Synthetic lot "+id,"Synthetic",status);
        return id;
    }
    UUID booking(UUID user, UUID lot, String state, Instant deadline) {
        UUID vehicle=UUID.randomUUID(), id=UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",
                vehicle,user,vehicle.toString().replace("-","").substring(0,16));
        jdbc.update("""
                INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type)
                VALUES(?,?,?,?,?,?,?,'CAR')
                """,id,lot,user,vehicle,Timestamp.from(deadline.minusSeconds(1800)),Timestamp.from(deadline),state);
        return id;
    }
    void hold(UUID reservation, UUID lot, String type, String status, Instant deadline) {
        jdbc.update("INSERT INTO capacity_holds(lot_id,vehicle_type,reservation_id,status,expires_at) VALUES(?,?,?,?,?)",
                lot,type,reservation,status,Timestamp.from(deadline));
    }
    void add(UUID user, UUID lot, String state, String holdState, long seconds) {
        Instant end=NOW.plusSeconds(seconds);
        UUID id=booking(user,lot,state,end);
        hold(id,lot,"CAR",holdState,end);
    }
    UsernamePasswordAuthenticationToken principal(UUID user, PortalType portal, RoleName role) {
        var p=new SmartParkPrincipal(user,"SYNTHETIC",portal,UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,null)));
        return new UsernamePasswordAuthenticationToken(p,null,List.of());
    }
    void result(UUID user, RoleName role, int n, Instant earliest) throws Exception {
        String date=earliest==null?"null":"\""+earliest+"\"";
        mvc.perform(get(PATH).with(authentication(principal(user,PortalType.GO,role))))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(content().json("{\"checkedAt\":\""+NOW+"\",\"dueCount\":"+n+",\"earliestHoldUntil\":"+date+"}",true));
    }
    @Test void emptyAndExactServerClockWindow() throws Exception {
        result(owner,RoleName.DRIVER,0,null);
        add(owner,lot,"CONFIRMED","HELD",600);
        add(owner,lot,"CONFIRMED","HELD",601);
        add(owner,lot,"CONFIRMED","HELD",0);
        add(owner,lot,"CONFIRMED","HELD",-1);
        add(owner,lot,"CONFIRMED","HELD",1);
        result(owner,RoleName.DRIVER,2,NOW.plusSeconds(1));
        result(owner,RoleName.GUEST,2,NOW.plusSeconds(1));
    }
    @Test void onlyMatchingCurrentHoldAndActiveLot() throws Exception {
        for(String state:List.of("PENDING","CHECKED_IN","CANCELLED","EXPIRED","NO_SHOW"))
            add(owner,lot,state,"HELD",120);
        for(String state:List.of("CONSUMED","RELEASED","EXPIRED"))
            add(owner,lot,"CONFIRMED",state,120);
        Instant end=NOW.plusSeconds(120);
        booking(owner,lot,"CONFIRMED",end);
        hold(booking(owner,lot,"CONFIRMED",end),otherLot,"CAR","HELD",end);
        hold(booking(owner,lot,"CONFIRMED",end),lot,"MOTORBIKE","HELD",end);
        hold(booking(owner,lot,"CONFIRMED",end),lot,"CAR","HELD",end.minusSeconds(1));
        add(owner,lot("SUSPENDED"),"CONFIRMED","HELD",120);
        result(owner,RoleName.DRIVER,0,null);
        add(owner,lot,"CONFIRMED","HELD",120);
        result(owner,RoleName.DRIVER,1,end);
    }
    @Test void ownScopeAndWrongPortal() throws Exception {
        add(owner,lot,"CONFIRMED","HELD",120);
        add(other,lot,"CONFIRMED","HELD",60);
        result(owner,RoleName.DRIVER,1,NOW.plusSeconds(120));
        result(other,RoleName.DRIVER,1,NOW.plusSeconds(60));
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH).with(authentication(principal(owner,PortalType.CONTROL,RoleName.SYS_ADMIN))))
                .andExpect(status().isForbidden());
    }
    @Test void readNeverMutatesReservationHoldOrNotification() throws Exception {
        add(owner,lot,"CONFIRMED","HELD",-1);
        add(owner,lot,"CONFIRMED","HELD",120);
        int before=jdbc.queryForObject("SELECT count(*) FROM notifications",Integer.class);
        result(owner,RoleName.DRIVER,1,NOW.plusSeconds(120));
        result(owner,RoleName.DRIVER,1,NOW.plusSeconds(120));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM reservations WHERE user_id=? AND status='CONFIRMED'",Integer.class,owner)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM capacity_holds h JOIN reservations r ON r.id=h.reservation_id WHERE r.user_id=? AND h.status='HELD'",Integer.class,owner)).isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM notifications",Integer.class)).isEqualTo(before);
    }
}
