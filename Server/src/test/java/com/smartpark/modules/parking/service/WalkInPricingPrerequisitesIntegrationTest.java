package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;
import static org.assertj.core.api.Assertions.*;

class WalkInPricingPrerequisitesIntegrationTest {
    static final Instant ENTRY=Instant.parse("2027-01-01T03:00:00Z");
    static EmbeddedPostgres pg;
    static DataSource ds;
    static JdbcTemplate jdbc;
    static UUID legacy,booked,oldLot,oldGate,oldTariff;
    UUID lot,gate,owner;
    AtomicReference<Instant> time;
    TransactionTemplate tx;
    WalkInPricingService service;

    @BeforeAll static void start()throws Exception{
        pg=EmbeddedPostgres.builder().start();ds=pg.getPostgresDatabase();
        Flyway.configure().dataSource(ds).target("20").load().migrate();jdbc=new JdbcTemplate(ds);
        oldLot=newLot();oldGate=newGate(oldLot);oldTariff=tariff(oldLot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        legacy=UUID.randomUUID();booked=UUID.randomUUID();UUID driver=newUser(),vehicle=UUID.randomUUID(),reservation=UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",vehicle,driver,plate());
        jdbc.update("INSERT INTO reservations(id,lot_id,user_id,vehicle_id,arrival_at,hold_until,status,vehicle_type) VALUES(?,?,?,?,?,?,'CHECKED_IN','CAR')",
                reservation,oldLot,driver,vehicle,Timestamp.from(ENTRY),Timestamp.from(ENTRY.plusSeconds(60)));
        jdbc.update("INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,entry_at,base_fee,total_fee,vehicle_type) VALUES(?,?,?,?,?,?,30000,30000,'CAR')",
                legacy,oldLot,plate(),oldGate,oldTariff,Timestamp.from(ENTRY));
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,user_id,plate_normalized,entry_gate_id,tariff_id,reservation_id,
                    entry_at,vehicle_type,pricing_status,pricing_tariff_version)
                VALUES(?,?,?,?,?,?,?,?,'CAR','PENDING_CALCULATION',1)
                """,booked,oldLot,driver,plate(),oldGate,oldTariff,reservation,Timestamp.from(ENTRY));
        // Actual pre-migration limitation: an unbooked pending row is impossible in V020.
        assertThatThrownBy(()->jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,entry_at,
                    vehicle_type,pricing_status,pricing_tariff_version)
                VALUES(?,?,?,?,?,?,'CAR','PENDING_CALCULATION',1)
                """,UUID.randomUUID(),oldLot,plate(),oldGate,oldTariff,Timestamp.from(ENTRY)))
                .isInstanceOf(DataIntegrityViolationException.class);
        System.out.println("RED before V021: V017 constraint rejects unbooked pending row");
        Flyway.configure().dataSource(ds).load().migrate();
        Flyway.configure().dataSource(ds).load().validate();
    }
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @AfterEach void clear(){SecurityContextHolder.clearContext();}
    @BeforeEach void setup(){
        lot=newLot();gate=newGate(lot);owner=newUser();grant(owner,lot,"OWNER");principal(owner,RoleName.OWNER,lot);
        time=new AtomicReference<>(ENTRY);Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;}
            public Clock withZone(ZoneId z){return this;}public Instant instant(){return time.get();}};
        var manager=new JdbcTransactionManager(ds);tx=new TransactionTemplate(manager);tx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        var catalog=new ParkingTariffCatalog(jdbc);service=new WalkInPricingService(jdbc,manager,new TenantAuthorizationService(),catalog,new ParkingTariffQuoteService(catalog),clock);
    }
    static UUID newLot(){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,?,?,0,0)",id,"Synthetic walk-in "+id,id.toString());return id;}
    static UUID newGate(UUID lot){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'IN','ENTRY')",id,lot);return id;}
    static UUID newUser(){UUID id=UUID.randomUUID();jdbc.update("INSERT INTO users(id,email,smart_id,full_name,password_hash) VALUES(?,?,?,'Synthetic walk-in','synthetic')",id,id+"@example.invalid","WI-"+id.toString().substring(0,12));return id;}
    static void grant(UUID user,UUID lot,String role){jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,?)",user,lot,role);}
    static String plate(){return "WI"+UUID.randomUUID().toString().replace("-","").substring(0,12).toUpperCase(Locale.ROOT);}
    static UUID tariff(UUID lot,VehicleType type,int version,String status,Instant from,Instant to,Long price){
        UUID id=UUID.randomUUID();jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from,effective_to) VALUES(?,?,?,?,?,?,?)",id,lot,type.name(),version,status,stamp(from),stamp(to));
        if(price!=null)jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,?)",id,price);return id;
    }
    static Timestamp stamp(Instant t){return t==null?null:Timestamp.from(t);}
    void principal(UUID actor,RoleName role,UUID scope){var p=new SmartParkPrincipal(actor,"SYNTHETIC",role.portalType(),UUID.randomUUID(),List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));}
    int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    void reject(org.assertj.core.api.ThrowableAssert.ThrowingCallable run,ErrorCode code){assertThatThrownBy(run).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.errorCode()).isEqualTo(code));}
    WalkInPricingService.AdmissionPin pin(String type){return tx.execute(s->service.prepareAdmission(lot,type));}
    UUID pending(String type){return tx.execute(s->persistFixture(service.prepareAdmission(lot,type)));}
    // Synthetic fixture only. Production admission wiring, vehicle/gate/capacity checks are not part of this internal prerequisite.
    UUID persistFixture(WalkInPricingService.AdmissionPin pin){
        UUID id=UUID.randomUUID();jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,entry_at,
                    vehicle_type,pricing_status,pricing_tariff_version,walk_in_pricing,walk_in_tariff_fingerprint,base_fee,total_fee)
                VALUES(?,?,?,?,?,?,?,'PENDING_CALCULATION',?,true,?,0,0)
                """,id,pin.lotId(),plate(),gate,pin.tariffId(),stamp(pin.entryAt()),pin.vehicleType().name(),pin.tariffVersion(),pin.tariffFingerprint());return id;
    }
    void untouched(UUID id){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND walk_in_pricing AND reservation_id IS NULL AND pricing_status='PENDING_CALCULATION' AND base_fee=0 AND total_fee=0 AND status='ACTIVE' AND paid_at IS NULL AND exit_at IS NULL AND pricing_finalized_at IS NULL",id)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",id)).isZero();
        assertThat(count("SELECT count(*) FROM booked_initial_settlements WHERE session_id=?",id)).isZero();
    }

    @Test void migrationPreservesLegacyAndBookedAndEnforcesExplicitProvenance(){
        // Fixture upgrades from V020 through the current schema; verify all four additive migrations.
        assertThat(count("SELECT count(*) FROM flyway_schema_history WHERE version IS NOT NULL AND success")).isEqualTo(24);
        assertThat(count("SELECT count(*) FROM flyway_schema_history WHERE version IN ('021','022','023','024') AND success")).isEqualTo(4);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND NOT walk_in_pricing AND walk_in_tariff_fingerprint IS NULL AND pricing_status='LEGACY' AND total_fee=30000 AND pricing_tariff_version IS NULL AND pricing_finalized_at IS NULL",legacy)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND NOT walk_in_pricing AND walk_in_tariff_fingerprint IS NULL AND reservation_id IS NOT NULL AND pricing_status='PENDING_CALCULATION' AND total_fee=0",booked)).isEqualTo(1);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET walk_in_pricing=true WHERE id=?",legacy)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET walk_in_pricing=true WHERE id=?",booked)).isInstanceOf(DataIntegrityViolationException.class);
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID id=pending("CAR");
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET walk_in_pricing=false WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET status='PAID' WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET total_fee=1 WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThat(ParkingPricingStatus.permitsExistingPayment("LEGACY")).isTrue();
        assertThat(ParkingPricingStatus.permitsExistingPayment("PENDING_CALCULATION")).isFalse();
        assertThat(ParkingPricingStatus.permitsExistingPayment("FINALIZED")).isFalse();untouched(id);
    }
    @Test void strictClassAndExistingUiAliasesNoFallback(){
        for(VehicleType type:VehicleType.values())assertThat(WalkInPricingService.parseVehicleType(type.name())).isEqualTo(type);
        assertThat(WalkInPricingService.parseVehicleType("Xe máy")).isEqualTo(VehicleType.MOTORBIKE);
        assertThat(WalkInPricingService.parseVehicleType("Ô tô con")).isEqualTo(VehicleType.CAR);
        assertThat(WalkInPricingService.parseVehicleType("Xe đạp điện")).isEqualTo(VehicleType.EBIKE);
        for(String bad:Arrays.asList(null,"","UNKNOWN","CARTRUCK","Xe khác"))reject(()->WalkInPricingService.parseVehicleType(bad),ErrorCode.VALIDATION_ERROR);
        for(VehicleType type:VehicleType.values()){
            UUID id=tariff(lot,type,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);var p=pin(type.name());
            assertThat(p.vehicleType()).isEqualTo(type);assertThat(p.tariffId()).isEqualTo(id);assertThat(p.entryAt()).isEqualTo(ENTRY);
            assertThat(p.tariffFingerprint()).matches("[0-9a-f]{64}");assertThat(p.totalFee()).isNull();assertThat(p.pricingStatus()).isEqualTo(ParkingPricingStatus.PENDING_CALCULATION);assertThat(p.paymentAuthorized()).isFalse();
        }
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
    @Test void missingWrongClassOrForeignLotCannotBorrowRate(){
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        tariff(lot,VehicleType.MOTORBIKE,1,"PUBLISHED",ENTRY.minusSeconds(60),null,500L);
        tariff(newLot(),VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,500L);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
    @Test void unpublishedExpiredFutureUnscheduledAndAmbiguousReject(){
        tariff(lot,VehicleType.CAR,1,"ARCHIVED",ENTRY.minusSeconds(60),null,500L);
        tariff(lot,VehicleType.CAR,2,"DRAFT",ENTRY.minusSeconds(60),null,500L);
        tariff(lot,VehicleType.CAR,3,"PUBLISHED",ENTRY.minusSeconds(7200),ENTRY,500L);
        tariff(lot,VehicleType.CAR,4,"PUBLISHED",ENTRY.plusSeconds(1),null,500L);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        UUID unscheduled=tariff(lot,VehicleType.CAR,5,"PUBLISHED",null,null,500L);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED' WHERE id=?",unscheduled);
        UUID effective=tariff(lot,VehicleType.CAR,6,"PUBLISHED",ENTRY,null,1234L);
        assertThat(pin("CAR").tariffId()).isEqualTo(effective);
        tariff(lot,VehicleType.CAR,7,"PUBLISHED",ENTRY.minusSeconds(1),null,600L);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
    }
    @Test void unsupportedMissingOrAmbiguousRulesReject(){
        UUID id=tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,null);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,1234)",id);
        jdbc.update("UPDATE tariffs SET free_minutes=1 WHERE id=?",id);reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET free_minutes=0 WHERE id=?",id);
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',60,2000)",id);
        reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
    }
    @Test void admissionNeedsCallerWriteTransactionAndPublicationLotLock(){
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        assertThatThrownBy(()->service.prepareAdmission(lot,"CAR")).isInstanceOf(IllegalStateException.class);
        tx.executeWithoutResult(status->{service.prepareAdmission(lot,"CAR");
            try(var other=ds.getConnection()){
                other.setAutoCommit(false);try(var statement=other.prepareStatement("SELECT id FROM lots WHERE id=? FOR UPDATE NOWAIT")){
                    statement.setObject(1,lot);
                    assertThatThrownBy(statement::executeQuery).isInstanceOfSatisfying(SQLException.class,e->assertThat(e.getSQLState()).isEqualTo("55P03"));
                }finally{other.rollback();}
            }catch(SQLException e){throw new IllegalStateException(e);}
        });
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
    @Test void previewExactElapsedBlocksAndNoUnknownFeeMutation(){
        tariff(lot,VehicleType.MOTORBIKE,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID id=pending("Xe máy");
        var zero=service.previewForPartner(lot,id);assertThat(zero.baseAmountVnd()).isZero();assertThat(zero.totalFee()).isNull();assertThat(zero.paymentAuthorized()).isFalse();
        time.set(ENTRY.plusNanos(1000));assertThat(service.previewForPartner(lot,id).baseAmountVnd()).isEqualTo(1234);
        time.set(ENTRY.plusSeconds(1800));assertThat(service.previewForPartner(lot,id).baseAmountVnd()).isEqualTo(1234);
        time.set(ENTRY.plusSeconds(1800).plusNanos(1000));assertThat(service.previewForPartner(lot,id).baseAmountVnd()).isEqualTo(2468);
        time.set(ENTRY.minusNanos(1000));reject(()->service.previewForPartner(lot,id),ErrorCode.VALIDATION_ERROR);untouched(id);
    }
    @Test void explicitConfiguredZeroStillOnlyBasePreview(){
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,0L);UUID id=pending("CAR");
        time.set(ENTRY.plusSeconds(3600));var preview=service.previewForPartner(lot,id);
        assertThat(preview.blockPriceVnd()).isZero();assertThat(preview.baseAmountVnd()).isZero();assertThat(preview.totalFee()).isNull();assertThat(preview.paymentAuthorized()).isFalse();untouched(id);
    }
    @Test void archivedPinSurvivesLaterPublicationAndNeverUsesNewRate(){
        UUID old=tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID id=pending("CAR");
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",stamp(ENTRY.plusSeconds(1800)),old);
        UUID next=tariff(lot,VehicleType.CAR,2,"PUBLISHED",ENTRY.plusSeconds(1800),null,5678L);
        time.set(ENTRY.plusSeconds(3600));var preview=service.previewForPartner(lot,id);
        assertThat(preview.tariffId()).isEqualTo(old);assertThat(preview.tariffVersion()).isEqualTo(1);assertThat(preview.baseAmountVnd()).isEqualTo(2468);
        assertThat(pin("CAR").tariffId()).isEqualTo(next);untouched(id);
    }
    @Test void invalidPinWrongLotClassVersionOrWindowFailsClosed(){
        UUID original=tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);var pin=pin("CAR");UUID id=pending("CAR");
        UUID foreign=tariff(newLot(),VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        UUID wrongLot=persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,foreign,1,ENTRY,pin.tariffFingerprint()));
        reject(()->service.previewForPartner(lot,wrongLot),ErrorCode.VERSION_CONFLICT);
        UUID other=tariff(lot,VehicleType.TRUCK,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        UUID wrongClass=persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,other,1,ENTRY,pin.tariffFingerprint()));
        reject(()->service.previewForPartner(lot,wrongClass),ErrorCode.VERSION_CONFLICT);
        UUID wrongVersion=persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,original,2,ENTRY,pin.tariffFingerprint()));
        reject(()->service.previewForPartner(lot,wrongVersion),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_from=? WHERE id=?",stamp(ENTRY.plusSeconds(1)),original);reject(()->service.previewForPartner(lot,id),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_from=?,effective_to=? WHERE id=?",stamp(ENTRY.minusSeconds(60)),stamp(ENTRY),original);reject(()->service.previewForPartner(lot,id),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_to=NULL,status='DRAFT' WHERE id=?",original);reject(()->service.previewForPartner(lot,id),ErrorCode.VERSION_CONFLICT);untouched(id);
    }
    @Test void explicitWalkInPinIsImmutableAndFingerprintRequired(){
        UUID original=tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);var p=pin("CAR");UUID id=pending("CAR");
        UUID another=tariff(lot,VehicleType.TRUCK,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET tariff_id=? WHERE id=?",another,id)).isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("immutable");
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET pricing_tariff_version=2 WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET vehicle_type='TRUCK' WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET entry_at=entry_at+interval '1 second' WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->jdbc.update("UPDATE parking_sessions SET walk_in_tariff_fingerprint=repeat('a',64) WHERE id=?",id)).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,original,1,ENTRY,null))).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(()->persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,original,1,ENTRY,"bad"))).isInstanceOf(DataIntegrityViolationException.class);
        UUID wrongHash=persistFixture(new WalkInPricingService.AdmissionPin(lot,VehicleType.CAR,original,1,ENTRY,"a".repeat(64)));
        reject(()->service.previewForPartner(lot,wrongHash),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE parking_sessions SET parking_note='Synthetic note' WHERE id=?",id);
        assertThat(service.previewForPartner(lot,id).baseAmountVnd()).isZero();
        assertThat(jdbc.queryForObject("SELECT walk_in_tariff_fingerprint FROM parking_sessions WHERE id=?",String.class,id)).isEqualTo(p.tariffFingerprint());untouched(id);
    }
    @Test void scopeAndLegacyBookedPreviewIsolation(){
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID id=pending("CAR");
        UUID other=newLot();grant(owner,other,"OWNER");principal(owner,RoleName.OWNER,other);
        reject(()->service.previewForPartner(lot,id),ErrorCode.FORBIDDEN);reject(()->pin("CAR"),ErrorCode.FORBIDDEN);
        reject(()->service.previewForPartner(other,id),ErrorCode.NOT_FOUND);
        grant(owner,oldLot,"OWNER");principal(owner,RoleName.OWNER,oldLot);
        reject(()->service.previewForPartner(oldLot,legacy),ErrorCode.VERSION_CONFLICT);
        reject(()->service.previewForPartner(oldLot,booked),ErrorCode.VERSION_CONFLICT);
        principal(owner,RoleName.DRIVER,null);reject(()->service.previewForPartner(lot,id),ErrorCode.FORBIDDEN);
        principal(owner,RoleName.OWNER,lot);untouched(id);
    }
    @Test void overflowIsNotSilentAndAdmissionDoesNotWrite(){
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,MAX_SAFE_VND);UUID id=pending("CAR");
        time.set(ENTRY.plusSeconds(1800));assertThat(service.previewForPartner(lot,id).baseAmountVnd()).isEqualTo(MAX_SAFE_VND);
        time.set(ENTRY.plusSeconds(1801));reject(()->service.previewForPartner(lot,id),ErrorCode.VALIDATION_ERROR);untouched(id);
    }
    @Test void directSameVersionRuleMutationCannotRepricePinnedWalkIn(){
        UUID id=tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID session=pending("CAR");
        time.set(ENTRY.plusSeconds(60));assertThat(service.previewForPartner(lot,session).baseAmountVnd()).isEqualTo(1234);
        jdbc.update("UPDATE tariff_rules SET price=5678 WHERE tariff_id=?",id);
        reject(()->service.previewForPartner(lot,session),ErrorCode.VERSION_CONFLICT);untouched(session);
    }
    @Test void directLegacyReclassificationCannotManufactureWalkInOrigin(){
        assertThatThrownBy(()->jdbc.update("""
                UPDATE parking_sessions SET walk_in_pricing=true,pricing_status='PENDING_CALCULATION',
                       pricing_tariff_version=1,walk_in_tariff_fingerprint=repeat('a',64),base_fee=0,total_fee=0 WHERE id=?
                """,legacy)).isInstanceOf(DataIntegrityViolationException.class).hasMessageContaining("immutable");
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='LEGACY' AND total_fee=30000 AND NOT walk_in_pricing",legacy)).isEqualTo(1);
    }
    @Test void revokedLiveRoleCannotPrepareOrPreviewWithStalePrincipal(){
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);UUID session=pending("CAR");
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",owner,lot);
        reject(()->pin("CAR"),ErrorCode.FORBIDDEN);
        reject(()->service.previewForPartner(lot,session),ErrorCode.FORBIDDEN);
        // A different live role is not authority in a stale principal holding only OWNER.
        grant(owner,lot,"MANAGER");reject(()->pin("CAR"),ErrorCode.FORBIDDEN);
        reject(()->service.previewForPartner(lot,session),ErrorCode.FORBIDDEN);
        principal(owner,RoleName.MANAGER,lot);assertThat(pin("CAR").tariffId()).isNotNull();
        assertThat(service.previewForPartner(lot,session).baseAmountVnd()).isZero();
        jdbc.update("UPDATE users SET status='SUSPENDED' WHERE id=?",owner);
        reject(()->pin("CAR"),ErrorCode.FORBIDDEN);reject(()->service.previewForPartner(lot,session),ErrorCode.FORBIDDEN);untouched(session);
    }
    @Test void competingLiveRoleWriterCannotAuthorizeAdmissionAndRetryAfterRelease()throws Exception{
        tariff(lot,VehicleType.CAR,1,"PUBLISHED",ENTRY.minusSeconds(60),null,1234L);
        try(var writer=ds.getConnection()){
            writer.setAutoCommit(false);try(var lock=writer.prepareStatement("SELECT id FROM user_roles WHERE user_id=? AND lot_id=? FOR UPDATE")){
                lock.setObject(1,owner);lock.setObject(2,lot);try(var rows=lock.executeQuery()){assertThat(rows.next()).isTrue();}
                long start=System.nanoTime();reject(()->pin("CAR"),ErrorCode.VERSION_CONFLICT);
                assertThat((System.nanoTime()-start)/1_000_000).isLessThan(3000);
            }finally{writer.rollback();}
        }
        assertThat(pin("CAR").tariffId()).isNotNull();assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
}
