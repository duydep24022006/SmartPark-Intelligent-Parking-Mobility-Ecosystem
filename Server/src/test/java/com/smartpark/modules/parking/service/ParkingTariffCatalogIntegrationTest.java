package com.smartpark.modules.parking.service;

import com.smartpark.common.domain.VehicleType;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.*;

class ParkingTariffCatalogIntegrationTest {
    private static final Instant NOW=Instant.parse("2026-12-30T01:00:00Z");
    static EmbeddedPostgres pg;
    static JdbcTemplate jdbc;
    ParkingTariffCatalog catalog;
    UUID a,b;

    @BeforeAll static void start() throws Exception {
        pg=EmbeddedPostgres.builder().start();
        Flyway.configure().dataSource(pg.getPostgresDatabase()).load().migrate();
        jdbc=new JdbcTemplate(pg.getPostgresDatabase());
    }
    @AfterAll static void stop() throws Exception {if(pg!=null)pg.close();}
    @BeforeEach void seed(){
        a=UUID.randomUUID();b=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",
                a,"Tariff fixture A "+a,a.toString(),b,"Tariff fixture B "+b,b.toString());
        catalog=new ParkingTariffCatalog(jdbc);
    }
    UUID tariff(UUID lot,VehicleType type,int version,String status,Instant from,Instant to){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from,effective_to) VALUES(?,?,?,?,?,?,?)",
                id,lot,type.name(),version,status,from==null?null:Timestamp.from(from),to==null?null:Timestamp.from(to));
        return id;
    }

    @Test void exactLotVehicleAndHalfOpenEffectiveWindow(){
        UUID first=tariff(a,VehicleType.CAR,1,"PUBLISHED",NOW.minusSeconds(60),NOW);
        UUID next=tariff(a,VehicleType.CAR,2,"PUBLISHED",NOW,null);
        UUID bike=tariff(a,VehicleType.MOTORBIKE,1,"PUBLISHED",NOW.minusSeconds(60),null);
        UUID another=tariff(b,VehicleType.CAR,1,"PUBLISHED",NOW.minusSeconds(60),null);
        tariff(a,VehicleType.CAR,3,"DRAFT",NOW,null);
        assertThat(catalog.resolve(a,VehicleType.CAR,NOW.minusSeconds(1)).id()).isEqualTo(first);
        assertThat(catalog.resolve(a,VehicleType.CAR,NOW).id()).isEqualTo(next);
        assertThat(catalog.resolve(a,VehicleType.MOTORBIKE,NOW).id()).isEqualTo(bike);
        assertThat(catalog.resolve(b,VehicleType.CAR,NOW).id()).isEqualTo(another);
    }
    @Test void missingWrongClassFutureOrArchivedNeverFallback(){
        tariff(a,VehicleType.MOTORBIKE,1,"PUBLISHED",NOW.minusSeconds(60),null);
        tariff(a,VehicleType.CAR,1,"PUBLISHED",NOW.plusSeconds(1),null);
        tariff(a,VehicleType.CAR,2,"ARCHIVED",NOW.minusSeconds(60),null);
        assertThatThrownBy(()->catalog.resolve(a,VehicleType.CAR,NOW))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class)
                .hasMessageContaining("MISSING");
    }
    @Test void overlappingPublishedRejectedInsteadOfChoosingLatest(){
        tariff(a,VehicleType.CAR,1,"PUBLISHED",NOW.minusSeconds(60),null);
        tariff(a,VehicleType.CAR,2,"PUBLISHED",NOW.minusSeconds(1),null);
        assertThatThrownBy(()->catalog.resolve(a,VehicleType.CAR,NOW))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class).hasMessageContaining("AMBIGUOUS");
    }
    @Test void legacyUnscheduledPublishedIsNotAnApprovedEffectiveVersion(){
        tariff(a,VehicleType.CAR,1,"PUBLISHED",null,null);
        assertThatThrownBy(()->catalog.resolve(a,VehicleType.CAR,NOW))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class).hasMessageContaining("UNSCHEDULED");
    }
    @Test void pinnedArchivedVersionRemainsExactAfterPublication(){
        UUID old=tariff(a,VehicleType.CAR,1,"PUBLISHED",NOW.minusSeconds(60),null);
        var pinned=catalog.resolve(a,VehicleType.CAR,NOW);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",Timestamp.from(NOW.plusSeconds(30)),old);
        UUID updated=tariff(a,VehicleType.CAR,2,"PUBLISHED",NOW.plusSeconds(30),null);
        assertThat(catalog.resolve(a,VehicleType.CAR,NOW.plusSeconds(60)).id()).isEqualTo(updated);
        assertThat(catalog.loadPinned(pinned.id(),a,VehicleType.CAR,pinned.version()).id()).isEqualTo(old);
        assertThatThrownBy(()->catalog.loadPinned(pinned.id(),b,VehicleType.CAR,pinned.version()))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
        assertThatThrownBy(()->catalog.loadPinned(pinned.id(),a,VehicleType.MOTORBIKE,pinned.version()))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
        assertThatThrownBy(()->catalog.loadPinned(pinned.id(),a,VehicleType.CAR,2))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
    }
}