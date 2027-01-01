package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.ParkingPricingStatus;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.domain.VehicleType;
import com.smartpark.modules.parking.dto.request.GatePayRequest;
import com.smartpark.modules.parking.dto.request.GateExitRequest;
import com.smartpark.modules.parking.dto.request.RecordEntryRequest;
import com.smartpark.modules.parking.repository.ParkingOccupancyQueryAdapter;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.test.context.TestPropertySource;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

// A distinct Spring context prevents reuse of a stopped inherited embedded PG fixture.
@TestPropertySource(properties="smartpark.test.walkin-admission-context=true")
class WalkInAdmissionIntegrationTest extends BookedEntryIntegrationTest {
    private WalkInPricingService pricing(Instant now){
        return new WalkInPricingService(jdbc,manager,auth,catalog,quotes,Clock.fixed(now,ZoneOffset.UTC));
    }
    private WalkInAdmissionService admission(){
        return new WalkInAdmissionService(jdbc,manager,auth,pricing(NOW),audit);
    }
    private static String plate(){return "W"+UUID.randomUUID().toString().replace("-","").substring(0,11).toUpperCase(Locale.ROOT);}
    private WalkInAdmissionService.Command cmd(String plate,String type){
        return new WalkInAdmissionService.Command(UUID.randomUUID(),gate,plate,type,true,WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null);
    }
    private void capacity(int n){jdbc.update("UPDATE lot_capacities SET capacity=? WHERE lot_id=? AND vehicle_type='CAR'",n,lot);}
    private UUID rate(UUID scope,String type,int version,String status,Instant from,Instant to,Long price){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from,effective_to) VALUES(?,?,?,?,?,?,?)",
                id,scope,type,version,status,from==null?null:Timestamp.from(from),to==null?null:Timestamp.from(to));
        if(price!=null)jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,?)",id,price);
        return id;
    }
    private void noFinancialOrGateWrites(){
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(count("SELECT count(*) FROM topup_orders WHERE session_id IN(SELECT id FROM parking_sessions WHERE lot_id=?)",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id IN(?,?)",gate,exitGate)).isZero();
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM capacity_holds WHERE id=? AND status='HELD'",hold)).isEqualTo(1);
    }
    private void noAdmission(){
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM audit_logs WHERE lot_id=? AND action='WALK_IN_ENTRY_CONFIRMED'",lot)).isZero();
        assertThat(count("SELECT count(*) FROM idempotency_records WHERE scope=? AND operation='WALK_IN_ADMISSION_V1'",lot+":"+guard)).isZero();
        noFinancialOrGateWrites();
    }
    private void pending(WalkInAdmissionService.Confirmed c){
        assertThat(c.pricingStatus()).isEqualTo(ParkingPricingStatus.PENDING_CALCULATION);
        assertThat(c.totalFee()).isNull();assertThat(c.paymentAuthorized()).isFalse();assertThat(c.exitAuthorized()).isFalse();
        assertThat(count("""
                SELECT count(*) FROM parking_sessions WHERE id=? AND lot_id=? AND reservation_id IS NULL
                AND walk_in_pricing AND walk_in_tariff_fingerprint=? AND tariff_id=? AND pricing_tariff_version=?
                AND pricing_status='PENDING_CALCULATION' AND status='ACTIVE' AND base_fee=0 AND total_fee=0
                AND user_id IS NULL AND vehicle_id IS NULL AND ticket_qr_code IS NULL AND guest_token_hash IS NULL
                AND paid_at IS NULL AND exit_at IS NULL AND pricing_finalized_at IS NULL
                """,c.sessionId(),lot,c.tariffFingerprint(),c.tariffId(),c.tariffVersion())).isEqualTo(1);
    }

    @Test void actualOwnerRatePinnedHistoricalAndNeverPayableZero(){
        capacity(2);var c=admission().recordConfirmed(lot,cmd(plate(),"CAR"));pending(c);
        assertThat(c.tariffId()).isEqualTo(tariff);assertThat(c.entryAt()).isEqualTo(NOW);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",Timestamp.from(NOW.plusSeconds(1800)),tariff);
        rate(lot,"CAR",2,"PUBLISHED",NOW.plusSeconds(1800),null,5678L);
        var later=pricing(NOW.plusSeconds(3600)).previewForPartner(lot,c.sessionId());
        assertThat(later.baseAmountVnd()).isEqualTo(2468L);assertThat(later.totalFee()).isNull();
        assertThat(later.tariffId()).isEqualTo(tariff);
        var visible=partner.listLotSessions(lot).stream().filter(s->s.id().equals(c.sessionId())).findFirst().orElseThrow();
        assertThat(visible.totalFee()).isNull();
        reject(()->partner.markSessionPaid(lot,c.sessionId(),new GatePayRequest(c.plate(),null,null)),ErrorCode.VERSION_CONFLICT);
        reject(()->partner.confirmSessionExit(lot,c.sessionId(),new GateExitRequest(c.plate(),null,null)),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND action='WALK_IN_ENTRY_CONFIRMED'",c.sessionId())).isEqualTo(1);
        pending(c);noFinancialOrGateWrites();
    }
    @Test void configuredZeroRemainsPendingAndExactTruckBicycleNeverCollapse(){
        capacity(2);jdbc.update("UPDATE tariff_rules SET price=0 WHERE tariff_id=?",tariff);
        var zero=admission().recordConfirmed(lot,cmd(plate(),"CAR"));pending(zero);
        assertThat(pricing(NOW.plusSeconds(3600)).previewForPartner(lot,zero.sessionId()).baseAmountVnd()).isZero();
        for(VehicleType t:List.of(VehicleType.TRUCK,VehicleType.BICYCLE,VehicleType.EBIKE,VehicleType.MOTORBIKE)){
            jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,?,2,0)",lot,t.name());
            UUID id=rate(lot,t.name(),1,"PUBLISHED",NOW.minusSeconds(60),null,456L);
            var c=admission().recordConfirmed(lot,cmd(plate(),t.name()));pending(c);
            assertThat(c.vehicleType()).isEqualTo(t);assertThat(c.tariffId()).isEqualTo(id);
        }
        noFinancialOrGateWrites();
    }
    @Test void missingWrongClassFutureExpiredOverlapAndMissingRuleReject(){
        capacity(4);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"TRUCK")),ErrorCode.CAPACITY_FULL);
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'TRUCK',2,0)",lot);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"TRUCK")),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_from=? WHERE id=?",Timestamp.from(NOW.plusSeconds(1)),tariff);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_from=?,effective_to=? WHERE id=?",Timestamp.from(NOW.minusSeconds(60)),Timestamp.from(NOW),tariff);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET effective_to=NULL WHERE id=?",tariff);
        UUID overlap=rate(lot,"CAR",2,"PUBLISHED",NOW.minusSeconds(30),null,555L);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED' WHERE id=?",overlap);
        jdbc.update("DELETE FROM tariff_rules WHERE tariff_id=?",tariff);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        noAdmission();
    }
    @Test void physicalFalseInvalidPlateClassGateAndForeignActorReject(){
        capacity(2);String p=plate();
        reject(()->admission().recordConfirmed(lot,new WalkInAdmissionService.Command(UUID.randomUUID(),gate,p,"CAR",false,
                WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.VALIDATION_ERROR);
        reject(()->admission().recordConfirmed(lot,cmd("1","CAR")),ErrorCode.VALIDATION_ERROR);
        reject(()->admission().recordConfirmed(lot,cmd(p,"CARTRUCK")),ErrorCode.VALIDATION_ERROR);
        reject(()->admission().recordConfirmed(lot,new WalkInAdmissionService.Command(UUID.randomUUID(),exitGate,p,"CAR",true,
                WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.VALIDATION_ERROR);
        UUID foreignGate=UUID.randomUUID();
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'OTHER','ENTRY')",foreignGate,other);
        reject(()->admission().recordConfirmed(lot,new WalkInAdmissionService.Command(UUID.randomUUID(),foreignGate,p,"CAR",true,
                WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.VALIDATION_ERROR);
        principal(otherUser,RoleName.OWNER,other);reject(()->admission().recordConfirmed(lot,cmd(p,"CAR")),ErrorCode.FORBIDDEN);
        principal(guard,RoleName.GUARD,lot);noAdmission();
    }
    @Test void permissionAvailabilityAndExplicitEvidenceReason(){
        capacity(2);
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='MANUAL_ENTRY'",lot);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        jdbc.update("UPDATE lot_capabilities SET enabled=true WHERE lot_id=? AND capability='MANUAL_ENTRY'",lot);
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        reject(()->admission().recordConfirmed(lot,new WalkInAdmissionService.Command(UUID.randomUUID(),gate,plate(),"CAR",true,
                WalkInAdmissionService.EvidenceState.MISSING_MANUAL,"bad")),ErrorCode.VALIDATION_ERROR);
        jdbc.update("""
                INSERT INTO lot_availability_versions(lot_id,version,opening_hours_json,accept_entry,reason,effective_at)
                VALUES(?,1,'{}'::jsonb,false,'Synthetic closure',?)
                """,lot,Timestamp.from(NOW));
        var manual=new WalkInAdmissionService.Command(UUID.randomUUID(),gate,plate(),"CAR",true,
                WalkInAdmissionService.EvidenceState.MISSING_MANUAL,"Synthetic camera unavailable");
        reject(()->admission().recordConfirmed(lot,manual),ErrorCode.VERSION_CONFLICT);noAdmission();
        jdbc.update("UPDATE lot_availability_versions SET accept_entry=true WHERE lot_id=?",lot);
        var c=admission().recordConfirmed(lot,manual);pending(c);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND after_data->>'evidenceState'='MISSING_MANUAL'",c.sessionId())).isEqualTo(1);
        noFinancialOrGateWrites();
    }
    @Test void heldCapacityNeverConsumedByWalkIn(){
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.CAPACITY_FULL);noAdmission();
        capacity(2);var c=admission().recordConfirmed(lot,cmd(plate(),"CAR"));pending(c);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.CAPACITY_FULL);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isEqualTo(1);noFinancialOrGateWrites();
    }
    @Test void theftAndWrongRegisteredClassRefusedAndNoOwnerIdentityInferred(){
        capacity(3);String p=plate();UUID v=UUID.randomUUID();
        jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type,theft_locked) VALUES(?,?,?,'CAR',true)",v,otherUser,p);
        reject(()->admission().recordConfirmed(lot,cmd(p,"CAR")),ErrorCode.FORBIDDEN);
        jdbc.update("UPDATE vehicles SET theft_locked=false,vehicle_type='TRUCK' WHERE id=?",v);
        reject(()->admission().recordConfirmed(lot,cmd(p,"CAR")),ErrorCode.VERSION_CONFLICT);noAdmission();
        jdbc.update("UPDATE vehicles SET vehicle_type='CAR' WHERE id=?",v);
        pending(admission().recordConfirmed(lot,cmd(p,"CAR")));noFinancialOrGateWrites();
    }
    @Test void liveBookedPlateMustUseItsOwnHoldAndQrFlow(){
        capacity(3);String booked=jdbc.queryForObject("SELECT plate_normalized FROM vehicles WHERE id=?",String.class,vehicle);
        reject(()->admission().recordConfirmed(lot,cmd(booked,"CAR")),ErrorCode.VERSION_CONFLICT);noAdmission();
    }
    @Test void sameIntentReplaysHistoricalReceiptAndChangedIntentConflicts(){
        capacity(4);var request=cmd(plate(),"CAR");
        var first=admission().recordConfirmed(lot,request);pending(first);
        jdbc.update("UPDATE lots SET status='SUSPENDED' WHERE id=?",lot);
        var replay=admission().recordConfirmed(lot,request);
        assertThat(replay.sessionId()).isEqualTo(first.sessionId());assertThat(replay.idempotentReplay()).isTrue();
        assertThat(replay.tariffFingerprint()).isEqualTo(first.tariffFingerprint());
        reject(()->admission().recordConfirmed(lot,new WalkInAdmissionService.Command(request.requestKey(),gate,plate(),"CAR",true,
                WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null)),ErrorCode.IDEMPOTENCY_CONFLICT);
        jdbc.update("UPDATE lots SET status='ACTIVE' WHERE id=?",lot);
        reject(()->admission().recordConfirmed(lot,cmd(request.actualPlate(),"CAR")),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM idempotency_records WHERE scope=? AND operation='WALK_IN_ADMISSION_V1'",lot+":"+guard)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE entity_id=? AND action='WALK_IN_ENTRY_CONFIRMED'",first.sessionId())).isEqualTo(1);
        noFinancialOrGateWrites();
    }
    @Test void staleLiveRoleAndInactiveActorCannotCreateOrReplay(){
        capacity(3);var request=cmd(plate(),"CAR");var c=admission().recordConfirmed(lot,request);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",guard,lot);
        reject(()->admission().recordConfirmed(lot,request),ErrorCode.FORBIDDEN);
        reject(()->admission().recordConfirmed(lot,cmd(plate(),"CAR")),ErrorCode.FORBIDDEN);
        jdbc.update("UPDATE user_roles SET status='ACTIVE' WHERE user_id=? AND lot_id=?",guard,lot);
        jdbc.update("UPDATE users SET status='LOCKED' WHERE id=?",guard);
        reject(()->admission().recordConfirmed(lot,request),ErrorCode.FORBIDDEN);
        pending(c);noFinancialOrGateWrites();
    }
    @Test void parallelCapacityLockReturnsConflictThenRetrySucceeds()throws Exception{
        capacity(2);var request=cmd(plate(),"CAR");var locked=new CountDownLatch(1);var release=new CountDownLatch(1);
        try(var pool=Executors.newSingleThreadExecutor()){
            var holder=pool.submit(()->new TransactionTemplate(manager).executeWithoutResult(st->{
                jdbc.queryForList("SELECT id FROM lot_capacities WHERE lot_id=? AND vehicle_type='CAR' FOR UPDATE",UUID.class,lot);
                locked.countDown();try{if(!release.await(10,TimeUnit.SECONDS))throw new AssertionError("Lock probe timeout");}
                catch(InterruptedException ex){Thread.currentThread().interrupt();throw new RuntimeException(ex);}
            }));
            try{assertThat(locked.await(10,TimeUnit.SECONDS)).isTrue();
                long start=System.nanoTime();reject(()->admission().recordConfirmed(lot,request),ErrorCode.VERSION_CONFLICT);
                assertThat((System.nanoTime()-start)/1_000_000).isLessThan(3000L);noAdmission();
            }finally{release.countDown();}
            holder.get(10,TimeUnit.SECONDS);
        }
        pending(admission().recordConfirmed(lot,request));noFinancialOrGateWrites();
    }
    @Test void concurrentLastSlotSameIntentCannotDuplicate()throws Exception{
        capacity(2);var request=cmd(plate(),"CAR");var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            Callable<UUID> attempt=()->{
                principal(guard,RoleName.GUARD,lot);try{start.await();return admission().recordConfirmed(lot,request).sessionId();}
                catch(ApiException ex){assertThat(ex.errorCode()).isEqualTo(ErrorCode.VERSION_CONFLICT);return null;}
                finally{clear();}
            };
            var one=pool.submit(attempt);var two=pool.submit(attempt);start.countDown();
            UUID a=one.get(10,TimeUnit.SECONDS),b=two.get(10,TimeUnit.SECONDS);
            assertThat(a!=null||b!=null).isTrue();
            if(a!=null&&b!=null)assertThat(a).isEqualTo(b);
            var retry=admission().recordConfirmed(lot,request);assertThat(retry.idempotentReplay()).isTrue();
            assertThat(retry.sessionId()).isEqualTo(a!=null?a:b);pending(retry);
        }
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isEqualTo(1);
        noFinancialOrGateWrites();
    }
    @Test void pinnedLotLockMustNotBlockLegacyForeignKeyInsert()throws Exception{
        jdbc.update("UPDATE lot_capacities SET capacity=2 WHERE lot_id=? AND vehicle_type='CAR'",lot);
        Clock fixed=Clock.fixed(NOW,ZoneOffset.UTC);
        var pricing=new WalkInPricingService(jdbc,manager,auth,catalog,quotes,fixed);
        var legacy=new PartnerParkingService(jdbc,auth,new ParkingOccupancyQueryAdapter(jdbc,fixed),audit,fixed);
        var ownerTx=new TransactionTemplate(manager);
        ownerTx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        var legacyTx=new TransactionTemplate(manager);
        legacyTx.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        var locked=new CountDownLatch(1);var release=new CountDownLatch(1);
        var pool=Executors.newSingleThreadExecutor();
        try{
            var holder=pool.submit(()->{
                principal(guard,RoleName.GUARD,lot);
                try{ownerTx.executeWithoutResult(st->{
                    pricing.prepareAdmission(lot,"CAR");locked.countDown();
                    try{if(!release.await(10,TimeUnit.SECONDS))throw new AssertionError("Probe lock timeout");}
                    catch(InterruptedException ex){Thread.currentThread().interrupt();throw new RuntimeException(ex);}
                    st.setRollbackOnly();
                });}finally{clear();}
            });
            assertThat(locked.await(10,TimeUnit.SECONDS)).isTrue();
            String plate="W"+UUID.randomUUID().toString().replace("-","").substring(0,12);
            assertThatCode(()->legacyTx.executeWithoutResult(st->{
                jdbc.execute("SET LOCAL lock_timeout='500ms'");
                var session=legacy.recordEntry(lot,new RecordEntryRequest(plate,"CAR","Synthetic lock probe"));
                assertThat(session.id()).isNotNull();
                st.setRollbackOnly();
            })).doesNotThrowAnyException();
            release.countDown();holder.get(10,TimeUnit.SECONDS);
            assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        }finally{release.countDown();pool.shutdownNow();}
    }

    @Test void globalActivePlateCannotBeAdmittedInAnotherLot(){
        capacity(4);String p=plate();var first=admission().recordConfirmed(lot,cmd(p,"CAR"));
        UUID otherGate=UUID.randomUUID();
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'OTHER','ENTRY')",otherGate,other);
        jdbc.update("INSERT INTO lot_capacities(lot_id,vehicle_type,capacity,reservation_quota) VALUES(?,'CAR',3,0)",other);
        for(String cap:List.of("MANUAL_ENTRY","PHOTO_CAPTURE"))
            jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,?,true)",other,cap);
        rate(other,"CAR",1,"PUBLISHED",NOW.minusSeconds(60),null,999L);
        principal(otherUser,RoleName.OWNER,other);
        var second=new WalkInAdmissionService.Command(UUID.randomUUID(),otherGate,p,"CAR",true,
                WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null);
        reject(()->admission().recordConfirmed(other,second),ErrorCode.VERSION_CONFLICT);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",other)).isZero();
        principal(guard,RoleName.GUARD,lot);pending(first);noFinancialOrGateWrites();
    }
    @Test void concurrentDistinctIntentsCannotOverfillLastSlot()throws Exception{
        capacity(2);var request1=cmd(plate(),"CAR");var request2=cmd(plate(),"CAR");
        var start=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)){
            java.util.function.Function<WalkInAdmissionService.Command,Callable<UUID>> attempt=request->()->{
                principal(guard,RoleName.GUARD,lot);try{start.await();return admission().recordConfirmed(lot,request).sessionId();}
                catch(ApiException ex){assertThat(ex.errorCode()).isIn(ErrorCode.VERSION_CONFLICT,ErrorCode.CAPACITY_FULL);return null;}
                finally{clear();}
            };
            var f1=pool.submit(attempt.apply(request1));var f2=pool.submit(attempt.apply(request2));start.countDown();
            UUID a=f1.get(10,TimeUnit.SECONDS),b=f2.get(10,TimeUnit.SECONDS);
            assertThat((a!=null?1:0)+(b!=null?1:0)).isEqualTo(1);
            var losing=a==null?request1:request2;
            reject(()->admission().recordConfirmed(lot,losing),ErrorCode.CAPACITY_FULL);
        }
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isEqualTo(1);
        noFinancialOrGateWrites();
    }
}
