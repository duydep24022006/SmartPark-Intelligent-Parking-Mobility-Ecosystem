package com.smartpark.modules.lot.service;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.Timestamp;
import java.time.*;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PublicArrivalHistoryIntegrationTest {
    // UTC Sunday, Monday in Vietnam.
    private static final Instant NOW = Instant.parse("2026-12-27T18:15:00Z");
    private static final ZoneId VN = ZoneId.of("Asia/Ho_Chi_Minh");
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
        @Bean @Primary Clock historyClock() { return Clock.fixed(NOW, ZoneOffset.UTC); }
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    record Lot(UUID id, UUID gate, UUID tariff) {}
    Lot lot;

    @BeforeEach void setup() { lot = lot("ACTIVE", "PUBLIC"); }
    Lot lot(String status, String type) {
        Lot l = new Lot(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude,status,lot_type) VALUES(?,?,?,0,0,?,?)",
                l.id(), "Synthetic arrival history " + l.id(), "Synthetic", status, type);
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'ENTRY','ENTRY')", l.gate(), l.id());
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",
                l.tariff(), l.id(), Timestamp.from(NOW.minusSeconds(50L*86400)));
        return l;
    }
    Instant window(int week) {
        return LocalDate.of(2026,12,28).minusWeeks(week).atTime(8,0).atZone(VN).toInstant();
    }
    void record(Lot l, Instant entry, String vehicle, String status, Instant exit) {
        String plate = UUID.randomUUID().toString().replace("-", "").substring(0, 16);
        jdbc.update("""
                INSERT INTO parking_sessions(lot_id,plate_normalized,entry_gate_id,tariff_id,vehicle_type,status,entry_at,exit_at)
                VALUES(?,?,?,?,?,?,?,?)
                """, l.id(), plate, l.gate(), l.tariff(), vehicle, status, Timestamp.from(entry),
                exit == null ? null : Timestamp.from(exit));
    }
    void add(Lot l, int week, int n) {
        for (int i=0; i<n; i++) {
            Instant t=window(week).plusSeconds(i);
            record(l,t,"CAR","COMPLETED",t.plusSeconds(60));
        }
    }
    String path(UUID id) { return "/api/v1/public/lots/" + id + "/arrival-history"; }
    void insufficient() throws Exception {
        mvc.perform(get(path(lot.id())).param("vehicleType","CAR").param("hour","8"))
                .andExpect(status().isOk()).andExpect(content().json("{\"status\":\"INSUFFICIENT_DATA\",\"countBand\":null}",true))
                .andExpect(header().string("Cache-Control","no-store"));
    }
    void band(String expected) throws Exception {
        mvc.perform(get(path(lot.id())).param("vehicleType","CAR").param("hour","8"))
                .andExpect(status().isOk()).andExpect(content().json("{\"status\":\"RECORDED\",\"countBand\":\""+expected+"\"}",true));
    }
    @Test void noDataIsNotZeroAndSparseWeeksAreSuppressed() throws Exception {
        insufficient();
        add(lot,1,25); add(lot,2,25); insufficient();
    }
    @Test void minimumThreeWeeksAndTenTotal() throws Exception {
        add(lot,1,3); add(lot,2,3); add(lot,3,3); insufficient();
        add(lot,4,1); band("FROM_10_TO_24");
        add(lot,4,15); band("FROM_25_TO_49");
        add(lot,4,25); band("AT_LEAST_50");
    }
    @Test void localWeekAndHourEdgesAndInvalidRowsAreExcluded() throws Exception {
        add(lot,1,3); add(lot,2,3); add(lot,3,3);
        Instant start=window(4);
        record(lot,start.minusNanos(1000),"CAR","COMPLETED",start);
        record(lot,start.plusSeconds(3600),"CAR","COMPLETED",start.plusSeconds(3601));
        record(lot,window(5),"CAR","COMPLETED",window(5).plusSeconds(60));
        record(lot,window(1).plusSeconds(86400),"CAR","COMPLETED",window(1).plusSeconds(86500));
        record(lot,window(0),"CAR","ACTIVE",null);
        record(lot,start,"CAR","CANCELLED",start.plusSeconds(60));
        record(lot,start,"CAR","EXCEPTION",null);
        record(lot,start,"CAR","COMPLETED",null);
        record(lot,start,"CAR","COMPLETED",start.minusSeconds(1));
        record(lot,start,"MOTORBIKE","COMPLETED",start.plusSeconds(60));
        add(lot("ACTIVE","PUBLIC"),4,50);
        insufficient();
        record(lot,start.plusSeconds(3599).plusNanos(999999000),"CAR","ACTIVE",null);
        band("FROM_10_TO_24");
        mvc.perform(get(path(lot.id())).param("vehicleType","MOTORBIKE").param("hour","8"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("INSUFFICIENT_DATA"));
    }
    @Test void privateInactiveAndMissingLotNotFound() throws Exception {
        for (UUID id : new UUID[]{ lot("ACTIVE","RESIDENTIAL").id(), lot("ACTIVE","COMMERCIAL").id(),
                lot("SUSPENDED","PUBLIC").id(), UUID.randomUUID() }) {
            mvc.perform(get(path(id)).param("vehicleType","CAR").param("hour","8"))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("NOT_FOUND"));
        }
    }
    @Test void malformedParametersRejected() throws Exception {
        for (String hour : new String[]{"-1","24","8.0","08","1e1","", "8,9"}) {
            mvc.perform(get(path(lot.id())).param("vehicleType","CAR").param("hour",hour))
                    .andExpect(status().isUnprocessableEntity());
        }
        for (String type : new String[]{"TRUCK","car","CAR,MOTORBIKE",""}) {
            mvc.perform(get(path(lot.id())).param("vehicleType",type).param("hour","8"))
                    .andExpect(status().isUnprocessableEntity());
        }
        mvc.perform(get(path(lot.id())).param("vehicleType","CAR").param("hour","8","9"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(get(path(lot.id())).param("vehicleType","CAR"))
                .andExpect(status().isUnprocessableEntity());
    }
}
