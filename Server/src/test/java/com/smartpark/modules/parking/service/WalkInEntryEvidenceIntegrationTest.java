package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository;
import com.smartpark.modules.identity.service.GoStrictEmailOtpPolicy;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

@TestPropertySource(properties="smartpark.test.walkin-entry-evidence=true")
class WalkInEntryEvidenceIntegrationTest extends BookedEntryIntegrationTest {
    @Autowired GateEvidenceRepository repository;
    @Autowired GoStrictEmailOtpPolicy strict;
    @Autowired GoEmailOtpRepository otp;
    UUID driverSession,guardSession;
    byte[] jpeg;
    FakeStore store;
    static final class FakeStore implements GateEvidenceStore{
        final Map<String,byte[]> objects=new ConcurrentHashMap<>();
        boolean unknownPut,brokenRead,missingRead,deleteFails;
        public void putIfAbsent(String key,byte[] bytes){objects.putIfAbsent(key,bytes.clone());if(unknownPut)throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);}
        public Optional<byte[]> read(String key){if(missingRead)return Optional.empty();if(brokenRead)return Optional.of(new byte[]{1});return Optional.ofNullable(objects.get(key));}
        public void delete(String key){if(deleteFails)throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);objects.remove(key);}
    }
    @BeforeEach void captureActors()throws Exception{
        // Fresh synthetic storage map per case: remove only unbound prior synthetic claims.
        jdbc.update("DELETE FROM walk_in_entry_evidence_claims WHERE state<>'ATTACHED'");
        driverSession=login(driver,"GO");guardSession=login(guard,"PARTNER");
        jdbc.update("INSERT INTO otp_codes(user_id,destination,purpose,code_hash,expires_at,used_at) VALUES(?,?,'EMAIL_VERIFIED','synthetic',?,?)",
                driver,driver+"@example.invalid",Timestamp.from(NOW),Timestamp.from(NOW.minusSeconds(1)));
        jpeg=GateEvidenceIntegrationTest.syntheticJpeg(java.awt.Color.BLUE);store=new FakeStore();
    }
    UUID login(UUID user,String portal){
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO auth_sessions(id,user_id,family_id,portal,refresh_token_hash,device_label,expires_at) VALUES(?,?,?,?,?,'synthetic',?)",
                id,user,UUID.randomUUID(),portal,UUID.randomUUID().toString(),Timestamp.from(NOW.plusSeconds(7200)));
        return id;
    }
    void setActor(UUID user,UUID session,RoleName role,UUID scope){
        var p=new SmartParkPrincipal(user,"SYNTHETIC",role.portalType(),session,List.of(new SmartParkPrincipal.RoleGrant(role,scope)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    void guard(){setActor(guard,guardSession,RoleName.GUARD,lot);}
    private GateEvidenceService evidence(Instant at,long quota){
        return new GateEvidenceService(repository,store,auth,audit,Clock.fixed(at,ZoneOffset.UTC),manager,true,quota);
    }
    private WalkInEntryEvidenceService claim(Instant at){return evidence(at,10000000).preEntryClaims();}
    private WalkInEntryQrService ordinaryQr(Instant at){return new WalkInEntryQrService(jdbc,manager,auth,strict,otp,Clock.fixed(at,ZoneOffset.UTC));}
    private String issue(Instant at){
        setActor(driver,driverSession,RoleName.DRIVER,null);String token=ordinaryQr(at).issue(lot).qrToken();guard();return token;
    }
    private WalkInAdmissionService admission(Instant at,AuditService chosenAudit){
        var clock=Clock.fixed(at,ZoneOffset.UTC);
        return new WalkInAdmissionService(jdbc,manager,auth,new WalkInPricingService(jdbc,manager,auth,catalog,quotes,clock),
                chosenAudit,ordinaryQr(at),claim(at));
    }
    private WalkInAdmissionService.Command photo(UUID request,String plate){
        return new WalkInAdmissionService.Command(request,gate,plate,"CAR",true,WalkInAdmissionService.EvidenceState.VERIFIED_CAPTURE,null);
    }
    private void capacity(){jdbc.update("UPDATE lot_capacities SET capacity=3 WHERE lot_id=?",lot);}
    private UUID upload(UUID request){guard();return claim(NOW).upload(lot,gate,request,actual,"CAR",jpeg).imageId();}
    private void ready(UUID image){assertThat(count("SELECT count(*) FROM walk_in_entry_evidence_claims WHERE image_id=? AND state='READY' AND verified_at IS NOT NULL AND attached_session_id IS NULL",image)).isEqualTo(1);}
    @Test void verifiedCaptureBorrowedPlateAndQrAttachOnceNoQuotaDoubleCount(){
        capacity();long before=repository.reservedBytes();
        UUID borrowed=UUID.randomUUID();jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",borrowed,otherUser,actual);
        UUID request=UUID.randomUUID(),image=upload(request);
        long size=GateEvidenceImage.canonicalize(jpeg).length;
        ready(image);assertThat(repository.reservedBytes()).isEqualTo(before+size);
        assertThat(count("SELECT count(*) FROM images WHERE id=?",image)).isZero();
        String token=issue(NOW);var cmd=photo(request,actual);
        var result=admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,cmd,token,image);
        assertThat(result.totalFee()).isNull();
        assertThat(result.evidenceState()).isEqualTo(WalkInAdmissionService.EvidenceState.VERIFIED_CAPTURE);
        assertThat(result.exitAuthorized()).isFalse();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND user_id=? AND vehicle_id IS NULL AND plate_normalized=?",result.sessionId(),driver,actual)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND session_id=? AND lot_id=? AND gate_id=? AND state='READY'",image,result.sessionId(),lot,gate)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM images WHERE id=? AND captured_by=? AND captured_at=? AND delete_after=captured_at+interval '30 days'",image,guard,Timestamp.from(NOW))).isEqualTo(1);
        assertThat(repository.reservedBytes()).isEqualTo(before+size);
        assertThat(repository.uploadCount(lot,guard,NOW.minusSeconds(1))).isEqualTo(1);
        assertThat(evidence(NOW,10000000).list(lot,result.sessionId())).hasSize(1);
        assertThat(evidence(NOW,10000000).content(lot,result.sessionId(),image)).isEqualTo(GateEvidenceImage.canonicalize(jpeg));
        assertThat(admission(NOW.plusSeconds(70),audit).recordVerifiedPhotoConfirmed(lot,cmd,token,image).idempotentReplay()).isTrue();
        assertThat(claim(NOW).upload(lot,gate,request,actual,"CAR",jpeg).historicalAttached()).isTrue();
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();
    }
    @Test void unknownPutAndCorruptReadNeverReadyRetrySameIntent(){
        guard();UUID request=UUID.randomUUID();store.unknownPut=true;store.brokenRead=true;
        reject(()->claim(NOW).upload(lot,gate,request,actual,"CAR",jpeg),ErrorCode.DEPENDENCY_UNAVAILABLE);
        UUID image=repository.preEntry().byIntent(lot,request,false).orElseThrow().image();
        assertThat(repository.preEntry().byId(image,false).orElseThrow().state()).isEqualTo("RESERVED");
        assertThat(store.objects).hasSize(1);
        store.brokenRead=false;store.unknownPut=false;
        reject(()->claim(NOW).upload(lot,gate,request,actual,"CAR",jpeg),ErrorCode.DEPENDENCY_UNAVAILABLE);
        assertThat(claim(NOW.plusSeconds(61)).upload(lot,gate,request,actual,"CAR",jpeg).imageId()).isEqualTo(image);
        ready(image);
        reject(()->claim(NOW.plusSeconds(61)).upload(lot,gate,request,"DIFFERENT123","CAR",jpeg),ErrorCode.IDEMPOTENCY_CONFLICT);
    }
    @Test void expiredCleanupUnknownDeleteRetainsQuotaThenScrubsAbandoned(){
        UUID image=upload(UUID.randomUUID());long before=repository.reservedBytes();long size=GateEvidenceImage.canonicalize(jpeg).length;
        store.deleteFails=true;
        reject(()->claim(NOW.plusSeconds(901)).cleanupOne(),ErrorCode.DEPENDENCY_UNAVAILABLE);
        // Other test claims may exist, so identify the exact claimed object in this local fixture.
        assertThat(repository.preEntry().byId(image,false).orElseThrow().state()).isEqualTo("DELETING");
        assertThat(repository.reservedBytes()).isEqualTo(before);
        store.deleteFails=false;
        assertThat(claim(NOW.plusSeconds(1022)).cleanupOne()).isTrue();
        assertThat(repository.preEntry().byId(image,false).orElseThrow().state()).isEqualTo("DELETED");
        assertThat(repository.preEntry().byId(image,false).orElseThrow().plate()).isNull();
        assertThat(repository.reservedBytes()).isEqualTo(before-size);
        assertThat(store.objects).isEmpty();
    }
    @Test void quotaAndIntentSharedWithOldPostCommitUpload(){
        guard();long before=repository.reservedBytes();long size=GateEvidenceImage.canonicalize(jpeg).length;
        var limited=evidence(NOW,before+size);UUID request=UUID.randomUUID();
        limited.preEntryClaims().upload(lot,gate,request,actual,"CAR",jpeg);
        UUID legacy=UUID.randomUUID();jdbc.update("INSERT INTO parking_sessions(id,lot_id,entry_gate_id,tariff_id,plate_normalized,vehicle_type,entry_at) VALUES(?,?,?,?,?,'CAR',?)",
                legacy,lot,gate,tariff,"LEGACY"+legacy.toString().substring(0,8),Timestamp.from(NOW));
        reject(()->limited.upload(lot,legacy,"ENTRY",request,jpeg),ErrorCode.IDEMPOTENCY_CONFLICT);
        reject(()->limited.upload(lot,legacy,"ENTRY",UUID.randomUUID(),jpeg),ErrorCode.QUOTA_EXCEEDED);
        assertThat(repository.reservedBytes()).isEqualTo(before+size);
        var both=evidence(NOW,before+2*size);
        assertThat(both.upload(lot,legacy,"ENTRY",UUID.randomUUID(),jpeg).created()).isTrue();
        assertThat(repository.reservedBytes()).isEqualTo(before+2*size);
        reject(()->both.preEntryClaims().upload(lot,gate,UUID.randomUUID(),actual,"CAR",jpeg),ErrorCode.QUOTA_EXCEEDED);
    }
    @Test void scopePlateAndPhysicalFailureAndRollbackLeaveBothProofsUsable(){
        capacity();UUID request=UUID.randomUUID(),image=upload(request);String token=issue(NOW);
        reject(()->admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,photo(request,"DIFFERENT123"),token,image),ErrorCode.DEPENDENCY_UNAVAILABLE);
        var falseCmd=new WalkInAdmissionService.Command(request,gate,actual,"CAR",false,WalkInAdmissionService.EvidenceState.VERIFIED_CAPTURE,null);
        reject(()->admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,falseCmd,token,image),ErrorCode.VALIDATION_ERROR);
        var failing=new AuditService(null,Clock.fixed(NOW,ZoneOffset.UTC)){
            @Override public void record(UUID a,UUID l,String action,String entity,UUID id,Map<String,Object> old,Map<String,Object> next,String reason){
                throw new IllegalStateException("Synthetic admission audit failure");
            }
        };
        assertThatThrownBy(()->admission(NOW,failing).recordVerifiedPhotoConfirmed(lot,photo(request,actual),token,image)).isInstanceOf(IllegalStateException.class);
        ready(image);
        assertThat(count("SELECT count(*) FROM images WHERE id=?",image)).isZero();
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND used_at IS NULL",driver)).isEqualTo(1);
        assertThat(admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,photo(request,actual),token,image).sessionId()).isNotNull();
    }
    @Test void concurrentRetryAndCleanupSkipLockedCannotConsumeTwice()throws Exception{
        capacity();UUID request=UUID.randomUUID(),image=upload(request);String token=issue(NOW);
        var tx=new TransactionTemplate(manager);
        // Simulate cleanup tick while the exact claim is locked by another transaction.
        var pool=Executors.newFixedThreadPool(2);
        try{
            tx.executeWithoutResult(st->{
                repository.preEntry().byId(image,true).orElseThrow();
                var cleanup=pool.submit(()->claim(NOW.plusSeconds(901)).cleanupOne());
                try{cleanup.get(5,TimeUnit.SECONDS);}catch(Exception e){throw new AssertionError(e);}
                ready(image);
            });
            var start=new CountDownLatch(1);var cmd=photo(request,actual);
            Callable<UUID> run=()->{guard();try{start.await();return admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,cmd,token,image).sessionId();}
                catch(ApiException e){assertThat(e.errorCode()).isEqualTo(ErrorCode.VERSION_CONFLICT);return null;}finally{clear();}};
            var a=pool.submit(run);var b=pool.submit(run);start.countDown();
            UUID first=a.get(10,TimeUnit.SECONDS),second=b.get(10,TimeUnit.SECONDS);
            assertThat(first!=null||second!=null).isTrue();
            if(first!=null&&second!=null)assertThat(first).isEqualTo(second);
            assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=?",image)).isEqualTo(1);
            assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=? AND user_id=?",lot,driver)).isEqualTo(1);
        }finally{pool.shutdownNow();}
    }
    @Test void staleOperatorSessionAndWrongGateCannotAttach()throws Exception{
        capacity();UUID request=UUID.randomUUID(),image=upload(request);String token=issue(NOW);
        var wrongGate=new WalkInAdmissionService.Command(request,exitGate,actual,"CAR",true,WalkInAdmissionService.EvidenceState.VERIFIED_CAPTURE,null);
        reject(()->admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,wrongGate,token,image),ErrorCode.VALIDATION_ERROR);
        UUID successor=login(guard,"PARTNER");
        jdbc.update("UPDATE auth_sessions SET revoked_at=? WHERE id=?",Timestamp.from(NOW),guardSession);
        reject(()->admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,photo(request,actual),token,image),ErrorCode.FORBIDDEN);
        setActor(guard,successor,RoleName.GUARD,lot);
        reject(()->admission(NOW,audit).recordVerifiedPhotoConfirmed(lot,photo(request,actual),token,image),ErrorCode.DEPENDENCY_UNAVAILABLE);
        ready(image);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND used_at IS NULL",driver)).isEqualTo(1);
    }
}
