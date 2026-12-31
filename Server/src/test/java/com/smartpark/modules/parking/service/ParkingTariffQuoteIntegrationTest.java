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

class ParkingTariffQuoteIntegrationTest {
    static EmbeddedPostgres pg;
    static JdbcTemplate jdbc;
    static final Instant NOW=Instant.parse("2026-12-30T01:00:00Z");
    UUID a,b;
    ParkingTariffQuoteService quotes;

    @BeforeAll static void start() throws Exception {
        pg=EmbeddedPostgres.builder().start();
        Flyway.configure().dataSource(pg.getPostgresDatabase()).load().migrate();
        jdbc=new JdbcTemplate(pg.getPostgresDatabase());
    }
    @AfterAll static void stop() throws Exception {if(pg!=null)pg.close();}
    @BeforeEach void seed(){
        a=UUID.randomUUID();b=UUID.randomUUID();
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0),(?,?,?,0,0)",
                a,"Quote fixture "+a,a.toString(),b,"Quote fixture "+b,b.toString());
        quotes=new ParkingTariffQuoteService(new ParkingTariffCatalog(jdbc));
    }
    UUID tariff(UUID lot,VehicleType vehicle,int version,Instant from,Instant to,int free,Long cap){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from,effective_to,free_minutes,daily_cap) VALUES(?,?,?,?,'PUBLISHED',?,?,?,?)",
                id,lot,vehicle.name(),version,Timestamp.from(from),to==null?null:Timestamp.from(to),free,cap);
        return id;
    }
    void rule(UUID tariff,String type,int mask,Integer block,long price){
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,day_mask,block_minutes,price) VALUES(?,?,?,?,?)",
                tariff,type,mask,block,price);
    }
    void valid(UUID tariff,int block,long price){rule(tariff,"ELAPSED_BLOCK",127,block,price);}
    @Test void exactLotClassAndConfiguredRates(){
        UUID aCar=tariff(a,VehicleType.CAR,1,NOW,null,0,null);valid(aCar,30,1234);
        UUID bCar=tariff(b,VehicleType.CAR,1,NOW,null,0,null);valid(bCar,60,5678);
        UUID aBike=tariff(a,VehicleType.MOTORBIKE,1,NOW,null,0,null);valid(aBike,30,900);
        var q=quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1801));
        assertThat(q.tariff().id()).isEqualTo(aCar);assertThat(q.amountVnd()).isEqualTo(2468);
        assertThat(quotes.quote(b,VehicleType.CAR,NOW,NOW.plusSeconds(1801)).amountVnd()).isEqualTo(5678);
        assertThat(quotes.quote(a,VehicleType.MOTORBIKE,NOW,NOW.plusSeconds(1801)).amountVnd()).isEqualTo(1800);
        assertThatThrownBy(()->quotes.quote(b,VehicleType.MOTORBIKE,NOW,NOW.plusSeconds(1)))
                .isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
    }
    @Test void entryWindowPinsVersionAcrossLaterBoundary(){
        UUID old=tariff(a,VehicleType.CAR,1,NOW.minusSeconds(60),NOW,0,null);valid(old,30,1000);
        UUID newer=tariff(a,VehicleType.CAR,2,NOW,null,0,null);valid(newer,30,2000);
        var past=quotes.quote(a,VehicleType.CAR,NOW.minusSeconds(1),NOW.plusSeconds(1800)); assertThat(past.tariff().id()).isEqualTo(old); assertThat(past.amountVnd()).isEqualTo(2000);
        assertThat(quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1800)).amountVnd()).isEqualTo(2000);
        assertThat(quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1800)).tariff().id()).isEqualTo(newer);
    }
    @Test void nanosecondBeforeBoundaryMustNotSilentlySelectNextTariff(){
        UUID old=tariff(a,VehicleType.CAR,1,NOW.minusSeconds(60),NOW,0,null);valid(old,30,1000);
        UUID newer=tariff(a,VehicleType.CAR,2,NOW,null,0,null);valid(newer,30,2000);
        for(Instant nanos:java.util.List.of(NOW.minusNanos(1),NOW.plusNanos(1))){
            assertThatThrownBy(()->quotes.quote(a,VehicleType.CAR,nanos,NOW.plusSeconds(1))).isInstanceOf(ParkingTariffCatalog.TimestampPrecisionException.class);
            assertThatThrownBy(()->new ParkingTariffCatalog(jdbc).resolve(a,VehicleType.CAR,nanos)).isInstanceOf(ParkingTariffCatalog.TimestampPrecisionException.class);
            assertThatThrownBy(()->quotes.quote(a,VehicleType.CAR,NOW,nanos.plusSeconds(1))).isInstanceOf(ParkingTariffCatalog.TimestampPrecisionException.class);
        }
        assertThat(quotes.quote(a,VehicleType.CAR,NOW.minusNanos(1000),NOW.plusSeconds(1)).tariff().id()).isEqualTo(old);
        assertThat(quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1)).tariff().id()).isEqualTo(newer);
        assertThat(quotes.quote(a,VehicleType.CAR,NOW.plusNanos(1000),NOW.plusSeconds(1)).tariff().id()).isEqualTo(newer);
    }    @Test void missingOrMultipleRulesFailClosedEvenWhenVersionExists(){
        UUID id=tariff(a,VehicleType.CAR,1,NOW,null,0,null);
        assertThatThrownBy(()->quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1))).isInstanceOf(ParkingTariffQuoteService.QuoteUnavailable.class);
        valid(id,30,1000);valid(id,60,2000);
        assertThatThrownBy(()->quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(1))).isInstanceOf(ParkingTariffQuoteService.QuoteUnavailable.class);
    }
    @Test void unsupportedTaxonomyAndPartialDayAndFreeCapCannotBeSilentlyIgnored(){
        UUID unknown=tariff(a,VehicleType.CAR,1,NOW,null,0,null);rule(unknown,"UNKNOWN",127,30,1000);
        UUID partial=tariff(a,VehicleType.MOTORBIKE,1,NOW,null,0,null);rule(partial,"ELAPSED_BLOCK",1,30,1000);
        UUID free=tariff(b,VehicleType.CAR,1,NOW,null,5,null);valid(free,30,1000);
        UUID cap=tariff(b,VehicleType.MOTORBIKE,1,NOW,null,0,5000L);valid(cap,30,1000);
        for(var lot:new UUID[]{a,b})for(var type:new VehicleType[]{VehicleType.CAR,VehicleType.MOTORBIKE})
            assertThatThrownBy(()->quotes.quote(lot,type,NOW,NOW.plusSeconds(60))).isInstanceOf(ParkingTariffQuoteService.QuoteUnavailable.class);
    }
    @Test void overlapAndZeroRatesAndNoParkingMutation(){
        UUID old=tariff(a,VehicleType.CAR,1,NOW.minusSeconds(60),null,0,null);valid(old,30,0);
        int before=jdbc.queryForObject("SELECT count(*) FROM parking_sessions",Integer.class);
        assertThat(quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(10)).amountVnd()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM parking_sessions",Integer.class)).isEqualTo(before);
        UUID other=tariff(a,VehicleType.CAR,2,NOW,null,0,null);valid(other,30,1000);
        assertThatThrownBy(()->quotes.quote(a,VehicleType.CAR,NOW,NOW.plusSeconds(10))).isInstanceOf(ParkingTariffCatalog.TariffUnavailable.class);
    }
}