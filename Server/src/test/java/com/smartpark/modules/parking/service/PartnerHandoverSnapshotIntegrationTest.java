package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.annotation.DirtiesContext;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.UUID;
import java.util.ArrayList;
import com.smartpark.modules.finance.dto.request.AssistedTopupRequest;
import com.smartpark.modules.finance.service.PartnerFinanceService;
import org.springframework.transaction.support.TransactionTemplate;
import static org.assertj.core.api.Assertions.*;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

// The inherited embedded PostgreSQL instance restarts per test class. Do not
// reuse the parent class's cached context and its already-closed connection pool.
@SpringBootTest(properties = "smartpark.test.handover-snapshot-context=true")
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class PartnerHandoverSnapshotIntegrationTest extends BookedEntryIntegrationTest {
    PartnerHandoverSnapshotService service(){
        return new PartnerHandoverSnapshotService(jdbc,manager,auth,new GateEvidenceRepository(jdbc),Clock.fixed(NOW,ZoneOffset.UTC));
    }
    UUID session(String status,Instant at,long fee){
        UUID id=UUID.randomUUID();String plate="H"+id.toString().replace("-","").substring(0,12);
        jdbc.update("""
                INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,entry_at,vehicle_type,status,base_fee,total_fee,paid_at,exit_at,ticket_qr_code)
                VALUES(?,?,?,?,?,?,'CAR',?,?,?,?,?,?)
                """,id,lot,plate,gate,tariff,Timestamp.from(at),status,fee,fee,
                "PAID".equals(status)||"COMPLETED".equals(status)?Timestamp.from(at.plusSeconds(1)):null,
                "COMPLETED".equals(status)?Timestamp.from(at.plusSeconds(2)):null,"H"+id.toString().substring(0,20));
        return id;
    }
    UUID shift(UUID who,UUID scope){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO shifts(id,lot_id,guard_id,opened_at) VALUES(?,?,?,?)",id,scope,who,Timestamp.from(NOW.minusSeconds(60)));
        return id;
    }
    UUID receipt(UUID shift,long amount,boolean ledger){
        return receipt(lot,shift,amount,ledger,currentKey(lot,UUID.randomUUID().toString()));
    }
    String currentKey(UUID scope,String raw){
        return "ASSISTED2:"+com.smartpark.common.security.TokenHasher.sha256Hex(scope+":"+raw);
    }
    String legacyKey(UUID scope,String raw){
        return "ASSISTED:"+scope.toString().substring(0,8)+":"+raw;
    }
    UUID receipt(UUID scope,UUID shift,long amount,boolean ledger,String key){
        UUID order=UUID.randomUUID(),payment=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO topup_orders(id,code,target_user_id,payer_user_id,service_type,provider,amount,status,expires_at,paid_at)
                VALUES(?,?,?,?,'ASSISTED_TOPUP','CASH',?,'SUCCESS',?,?)
                """,order,"AST"+order.toString().substring(0,15),driver,guard,amount,Timestamp.from(NOW.plusSeconds(60)),Timestamp.from(NOW));
        jdbc.update("""
                INSERT INTO payments(id,lot_id,user_id,shift_id,topup_order_id,purpose,amount,provider,auth_method,status,idempotency_key,paid_at)
                VALUES(?,?,?,?,?,'ASSISTED_TOPUP',?,'CASH','CASH','PAID',?,?)
                """,payment,scope,driver,shift,order,amount,key,Timestamp.from(NOW));
        if(ledger)jdbc.update("""
                INSERT INTO wallet_transactions(wallet_id,payment_id,topup_order_id,balance_type,type,delta,balance_after,entry_key)
                VALUES(?,?,?,'MAIN','TOPUP',?,?,?)
                """,wallet,payment,order,amount,amount,"LEDGER:"+key);
        return payment;
    }
    @Test void wholeLotCountsIndependentOfRecentLimitAndPaidNotReceipt(){
        UUID pending=entry.recordConfirmed(lot,normal()).sessionId();
        UUID paid=session("PAID",NOW.minusSeconds(2),30000);
        session("EXCEPTION",NOW.minusSeconds(3),10000);
        for(int i=1;i<=22;i++)session("AWAITING_PAYMENT",NOW.minusSeconds(i+5),1000);
        for(int i=1;i<=80;i++)session("COMPLETED",NOW.plusSeconds(i),1000);
        assertThat(partner.listLotSessions(lot)).hasSize(80).allMatch(s->s.status().equals("COMPLETED"));
        var result=service().snapshot(lot);
        assertThat(result.asOf()).isEqualTo(NOW);
        assertThat(result.presence().total()).isEqualTo(25);
        assertThat(result.presence().paidWaitingExit()).isEqualTo(1);
        assertThat(result.presence().pendingPrice()).isEqualTo(1);
        assertThat(result.presence().attentionTotal()).isEqualTo(25);
        assertThat(result.attention()).hasSize(20);
        assertThat(result.attentionTruncated()).isTrue();
        jdbc.update("UPDATE parking_sessions SET status='COMPLETED' WHERE lot_id=? AND status='AWAITING_PAYMENT'",lot);
        var smaller=service().snapshot(lot);
        assertThat(smaller.attention()).anySatisfy(a->{assertThat(a.sessionId()).isEqualTo(pending);assertThat(a.recordedFeeVnd()).isNull();});
        assertThat(smaller.attention()).anySatisfy(a->{assertThat(a.sessionId()).isEqualTo(paid);assertThat(a.recordedFeeVnd()).isEqualTo(30000);});
        assertThat(smaller.ownShift().state()).isEqualTo(PartnerHandoverSnapshotService.ShiftState.NO_OPEN_SHIFT);
        assertThat(smaller.ownShift().assistedTopups()).isNull();
        assertThat(count("SELECT count(*) FROM shifts WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",paid)).isZero();
    }
    @Test void ownShiftScopeAndLiveClaimIntersection(){
        UUID mine=shift(guard,lot);UUID theirs=shift(otherUser,lot);shift(guard,other);
        receipt(theirs,10000,true);
        var own=service().snapshot(lot);
        assertThat(own.ownShift().shiftId()).isEqualTo(mine);
        assertThat(own.lotRecordedOpenShiftCount()).isNull();
        assertThat(own.ownShift().assistedTopups().verifiedCount()).isZero();
        reject(()->service().snapshot(other),ErrorCode.FORBIDDEN);
        principal(otherUser,RoleName.OWNER,lot);reject(()->service().snapshot(lot),ErrorCode.FORBIDDEN);
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'OWNER')",otherUser,lot);
        assertThat(service().snapshot(lot).lotRecordedOpenShiftCount()).isEqualTo(2);
        principal(guard,RoleName.GUARD,lot);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",guard,lot);
        reject(()->service().snapshot(lot),ErrorCode.FORBIDDEN);
    }
    @Test void exactAssistedReceiptAndInvalidExtraOrUnsafeAmountRemainUnknown(){
        UUID mine=shift(guard,lot);UUID payment=receipt(mine,10000,true);
        var first=service().snapshot(lot).ownShift();
        assertThat(first.assistedTopups().verifiedAmountVnd()).isEqualTo(10000L);
        assertThat(first.assistedTopups().verifiedCount()).isEqualTo(1);
        assertThat(first.assistedTopups().coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.VERIFIED_RECORDS_ONLY);
        assertThat(first.openingCashVnd()).isNull();assertThat(first.countedCashVnd()).isNull();
        assertThat(first.expectedCashVnd()).isNull();assertThat(first.differenceVnd()).isNull();
        assertThat(first.verifiedParkingCashVnd()).isNull();
        receipt(mine,20000,true);
        assertThat(service().snapshot(lot).ownShift().assistedTopups().verifiedAmountVnd()).isEqualTo(30000L);
        receipt(mine,MAX_SAFE_VND+1,true);
        assertThat(service().snapshot(lot).ownShift().assistedTopups().verifiedAmountVnd()).isNull();
        jdbc.update("""
                INSERT INTO wallet_transactions(wallet_id,payment_id,balance_type,type,delta,balance_after,entry_key)
                VALUES(?,?,'BONUS','TOPUP',1,1,?)
                """,wallet,payment,"EXTRA-"+payment);
        receipt(mine,20000,false);
        var invalid=service().snapshot(lot).ownShift().assistedTopups();
        assertThat(invalid.verifiedCount()).isEqualTo(1);
        assertThat(invalid.verifiedAmountVnd()).isNull();
        assertThat(invalid.coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.UNKNOWN_PROVENANCE);
        assertThat(count("SELECT count(*) FROM payments WHERE shift_id=?",mine)).isEqualTo(4);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isEqualTo(4);
    }
    @Test void recordedQueueRejectsForeignSessionAndDeviceAssociations(){
        UUID foreignGate=UUID.randomUUID(),foreignSession=UUID.randomUUID(),localDevice=UUID.randomUUID(),foreignDevice=UUID.randomUUID(),foreignTariff=UUID.randomUUID();
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction) VALUES(?,?,'OTHER','ENTRY')",foreignGate,other);
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',1,'PUBLISHED',?)",foreignTariff,other,Timestamp.from(NOW.minusSeconds(60)));
        jdbc.update("INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,vehicle_type) VALUES(?,?,?,?,?,'CAR')",
                foreignSession,other,"F"+foreignSession.toString().substring(0,12),foreignGate,foreignTariff);
        jdbc.update("INSERT INTO session_exceptions(lot_id,gate_id,session_id,reason_code) VALUES(?,?,?,'FOREIGN')",lot,gate,foreignSession);
        jdbc.update("INSERT INTO session_exceptions(lot_id,gate_id,reason_code) VALUES(?,?,'LOCAL')",lot,gate);
        jdbc.update("INSERT INTO devices(id,lot_id,name,connection_type,api_key_hash) VALUES(?,?,'Local','HTTP',?),(?,?,'Foreign','HTTP',?)",
                localDevice,lot,localDevice.toString(),foreignDevice,other,foreignDevice.toString());
        jdbc.update("INSERT INTO operation_incidents(lot_id,device_id,severity) VALUES(?,?,'WARN'),(?,?,'WARN')",
                lot,localDevice,lot,foreignDevice);
        var result=service().snapshot(lot);
        assertThat(result.presence().total()).isZero();
        assertThat(result.exceptions().openSessionExceptions()).isEqualTo(1);
        assertThat(result.exceptions().openDeviceIncidents()).isEqualTo(1);
        assertThat(result.exceptions().completeQueue()).isFalse();
    }
    @Test void evidenceRetentionAndRecordedQueueNoMutation(){
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        UUID manual=entry.recordConfirmed(lot,command(true,com.smartpark.common.domain.VehicleType.CAR,BookedEntryService.EvidenceState.MISSING_MANUAL,"Synthetic camera unavailable")).sessionId();
        UUID ready=session("ACTIVE",NOW.minusSeconds(50),0), expired=session("ACTIVE",NOW.minusSeconds(60),0), reserved=session("ACTIVE",NOW.minusSeconds(70),0);
        var repo=new GateEvidenceRepository(jdbc);
        for(UUID id:java.util.List.of(ready,expired,reserved)){
            UUID image=UUID.randomUUID();
            repo.reserve(image,lot,id,guard,"ENTRY",gate,UUID.randomUUID(),"synthetic/"+image,new byte[]{1},"a".repeat(64),
                    NOW.minusSeconds(60),id.equals(expired)?NOW:NOW.plusSeconds(60));
            if(!id.equals(reserved))jdbc.update("UPDATE gate_evidence SET state='READY' WHERE image_id=?",image);
        }
        jdbc.update("INSERT INTO session_exceptions(lot_id,gate_id,session_id,reason_code) VALUES(?,?,?,'TEST')",lot,gate,manual);
        jdbc.update("INSERT INTO session_exceptions(lot_id,gate_id,reason_code,status) VALUES(?,?,'CLOSED_TEST','RESOLVED')",lot,gate);
        var result=service().snapshot(lot);
        assertThat(result.photoCaptureEnabled()).isFalse();
        assertThat(result.entryEvidence()).isEqualTo(new GateEvidenceRepository.EntryCoverage(1,1,1,1));
        assertThat(result.recordedManualMissingEntry()).isEqualTo(1);
        assertThat(result.exceptions().openSessionExceptions()).isEqualTo(1);
        assertThat(result.exceptions().completeQueue()).isFalse();
        assertThat(service().snapshot(lot)).isEqualTo(result);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE lot_id=?",lot)).isEqualTo(3);
        assertThat(count("SELECT count(*) FROM session_exceptions WHERE lot_id=?",lot)).isEqualTo(2);
        assertThat(count("SELECT count(*) FROM shifts WHERE lot_id=?",lot)).isZero();
    }
    @Test void oldestTwentyAreExactAndSnapshotTransactionIsDatabaseReadOnly(){
        var ids=new ArrayList<UUID>();
        for(int n=0;n<25;n++) ids.add(session("AWAITING_PAYMENT",NOW.minusSeconds(100-n),1000));
        for(int n=0;n<90;n++) session("COMPLETED",NOW.plusSeconds(n),1000);
        var evidence=new GateEvidenceRepository(jdbc){
            @Override public EntryCoverage entryCoverage(UUID scope,java.time.Instant now){
                assertThat(jdbc.queryForObject("SHOW transaction_read_only",String.class)).isEqualTo("on");
                assertThat(jdbc.queryForObject("SHOW transaction_isolation",String.class)).isEqualTo("repeatable read");
                return super.entryCoverage(scope,now);
            }
        };
        var candidate=new PartnerHandoverSnapshotService(jdbc,manager,auth,evidence,Clock.fixed(NOW,ZoneOffset.UTC));
        var result=candidate.snapshot(lot);
        assertThat(result.presence().total()).isEqualTo(25);
        assertThat(result.attention().stream().map(PartnerHandoverSnapshotService.Attention::sessionId).toList())
                .containsExactlyElementsOf(ids.subList(0,20));
        assertThat(result.attentionTruncated()).isTrue();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isEqualTo(115);
        assertThat(count("SELECT count(*) FROM shifts WHERE lot_id=?",lot)).isZero();
    }
    @Test void delegatedClaimCannotBorrowLiveManagerRoleAndInactiveUserDenied(){
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'MANAGER')",guard,lot);
        assertThat(service().snapshot(lot).lotRecordedOpenShiftCount()).isNull();
        principal(guard,RoleName.MANAGER,lot);
        assertThat(service().snapshot(lot).lotRecordedOpenShiftCount()).isZero();
        jdbc.update("UPDATE users SET status='LOCKED' WHERE id=?",guard);
        reject(()->service().snapshot(lot),ErrorCode.FORBIDDEN);
    }
    @Test void localComplaintExtendsRecordedEvidenceButNotBeyondNinetyDays(){
        UUID recent=session("ACTIVE",NOW.minusSeconds(3600),0),old=session("ACTIVE",NOW.minusSeconds(100*86400L),0);
        var repo=new GateEvidenceRepository(jdbc);
        UUID image1=UUID.randomUUID(),image2=UUID.randomUUID();
        repo.reserve(image1,lot,recent,guard,"ENTRY",gate,UUID.randomUUID(),"peer/"+image1,new byte[]{1},"a".repeat(64),
                NOW.minusSeconds(3600),NOW.minusSeconds(1));
        repo.reserve(image2,lot,old,guard,"ENTRY",gate,UUID.randomUUID(),"peer/"+image2,new byte[]{1},"b".repeat(64),
                NOW.minusSeconds(100*86400L),NOW.minusSeconds(1));
        jdbc.update("UPDATE gate_evidence SET state='READY' WHERE image_id IN (?,?)",image1,image2);
        jdbc.update("INSERT INTO support_tickets(user_id,lot_id,session_id,subject) VALUES(?,?,?,'Synthetic peer hold'),(?,?,?,'Synthetic old hold')",
                driver,lot,recent,driver,lot,old);
        var snapshot=service().snapshot(lot);
        assertThat(snapshot.entryEvidence()).isEqualTo(new GateEvidenceRepository.EntryCoverage(1,0,1,0));
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE lot_id=?",lot)).isEqualTo(2);
    }
    @Test void currentSyntheticWriterReceiptIsVerifiedWithoutSnapshotFinancialWrites(){
        UUID mine=shift(guard,lot);
        var writer=new PartnerFinanceService(jdbc,auth,audit,Clock.fixed(NOW,ZoneOffset.UTC));
        var response=new TransactionTemplate(manager).execute(tx->writer.assistedTopup(lot,
                new AssistedTopupRequest("B-"+driver.toString().substring(0,12),15000L,"peer-fixture-key",null),
                "peer-fixture-key"));
        assertThat(response).isNotNull();
        assertThat(jdbc.queryForObject("SELECT idempotency_key FROM payments WHERE id=?",String.class,response.paymentId()))
                .matches("ASSISTED2:[0-9a-f]{64}");
        Long balance=jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet);
        assertThat(balance).isEqualTo(115000L);
        var snapshot=service().snapshot(lot);
        assertThat(snapshot.ownShift().shiftId()).isEqualTo(mine);
        assertThat(snapshot.ownShift().assistedTopups().verifiedAmountVnd()).isEqualTo(15000L);
        assertThat(snapshot.ownShift().assistedTopups().coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.VERIFIED_RECORDS_ONLY);
        assertThat(service().snapshot(lot)).isEqualTo(snapshot);
        assertThat(jdbc.queryForObject("SELECT main_balance FROM wallets WHERE id=?",Long.class,wallet)).isEqualTo(balance);
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments WHERE shift_id=?",mine)).isEqualTo(1);
    }
    @Test void unrelatedAuditEntityCannotProveBookedManualEntry(){
        UUID local=session("ACTIVE",NOW.minusSeconds(100),0);
        jdbc.update("""
                INSERT INTO audit_logs(actor_id,lot_id,action,entity_type,entity_id,after_data,request_id)
                VALUES(?,?,'BOOKED_ENTRY_CONFIRMED','WALLET',?,CAST(? AS jsonb),?)
                """,guard,lot,local,"{\"evidenceState\":\"MISSING_MANUAL\"}",UUID.randomUUID());
        assertThat(service().snapshot(lot).recordedManualMissingEntry()).isZero();
    }
    @Test void contradictorySuccessfulReceiptWithExpiredOrderCannotBeVerified(){
        UUID mine=shift(guard,lot);UUID payment=receipt(mine,10000,true);
        jdbc.update("UPDATE topup_orders SET expires_at=? WHERE id=(SELECT topup_order_id FROM payments WHERE id=?)",
                Timestamp.from(NOW.minusSeconds(1)),payment);
        var result=service().snapshot(lot).ownShift().assistedTopups();
        assertThat(result.coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.UNKNOWN_PROVENANCE);
        assertThat(result.verifiedAmountVnd()).isNull();
    }
    @Test void wrongBookedAuditReservationAndGateDoNotProveManualEvidence(){
        UUID session=entry.recordConfirmed(lot,normal()).sessionId();
        jdbc.update("""
                INSERT INTO audit_logs(actor_id,lot_id,action,entity_type,entity_id,after_data,request_id)
                VALUES(?,?,'BOOKED_ENTRY_CONFIRMED','PARKING_SESSION',?,
                  jsonb_build_object('evidenceState','MISSING_MANUAL','reservationId',?::text,'gateId',?::text,'physicalConfirmed',true),?)
                """,guard,lot,session,UUID.randomUUID(),gate,UUID.randomUUID());
        jdbc.update("""
                INSERT INTO audit_logs(actor_id,lot_id,action,entity_type,entity_id,after_data,request_id)
                VALUES(?,?,'BOOKED_ENTRY_CONFIRMED','PARKING_SESSION',?,
                  jsonb_build_object('evidenceState','MISSING_MANUAL','reservationId',?::text,'gateId',?::text,'physicalConfirmed',true),?)
                """,guard,lot,session,reservation,exitGate,UUID.randomUUID());
        assertThat(service().snapshot(lot).recordedManualMissingEntry()).isZero();
    }
    @Test void impossibleAssistedNamespaceNeverVerifies(){
        UUID mine=shift(guard,lot);
        receipt(lot,mine,10000,true,"ASSISTED2:"+UUID.randomUUID());
        var result=service().snapshot(lot).ownShift().assistedTopups();
        assertThat(result.coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.UNKNOWN_PROVENANCE);
        assertThat(result.verifiedCount()).isZero();
        assertThat(result.verifiedAmountVnd()).isNull();
    }
    @Test void legacyNamespaceMustMatchLotAndCurrentHashIsLowercase(){
        UUID mine=shift(guard,lot);
        receipt(lot,mine,10000,true,legacyKey(lot,"Actual-legacy:key"));
        assertThat(service().snapshot(lot).ownShift().assistedTopups().verifiedAmountVnd()).isEqualTo(10000L);
        receipt(lot,mine,10000,true,legacyKey(other,"wrong-lot"));
        receipt(lot,mine,10000,true,"ASSISTED2:"+"A".repeat(64));
        receipt(lot,mine,10000,true,legacyKey(lot,"\tbad-raw"));
        var result=service().snapshot(lot).ownShift().assistedTopups();
        assertThat(result.coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.UNKNOWN_PROVENANCE);
        assertThat(result.verifiedCount()).isEqualTo(1);
        assertThat(result.verifiedAmountVnd()).isNull();
    }
    @Test void oldAndNewSameLogicalKeyAcrossShiftsHoldButOtherLotDoesNot(){
        String raw="same-logical-retry";
        UUID mine=shift(guard,lot),foreign=shift(guard,other),theirs=shift(otherUser,lot);
        receipt(lot,mine,10000,true,currentKey(lot,raw));
        receipt(other,foreign,10000,true,legacyKey(other,raw));
        assertThat(service().snapshot(lot).ownShift().assistedTopups().verifiedAmountVnd()).isEqualTo(10000L);
        receipt(lot,theirs,10000,true,legacyKey(lot,raw));
        var result=service().snapshot(lot).ownShift().assistedTopups();
        assertThat(result.coverage()).isEqualTo(PartnerHandoverSnapshotService.ReceiptCoverage.UNKNOWN_PROVENANCE);
        assertThat(result.verifiedAmountVnd()).isNull();
        assertThat(result.verifiedCount()).isZero();
    }
}
