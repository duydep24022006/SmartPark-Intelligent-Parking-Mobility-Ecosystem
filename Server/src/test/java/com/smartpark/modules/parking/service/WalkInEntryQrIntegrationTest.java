package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.*;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository;
import com.smartpark.modules.identity.service.GoStrictEmailOtpPolicy;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.TestPropertySource;
import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;

@TestPropertySource(properties="smartpark.test.walkin-entry-qr-context=true")
class WalkInEntryQrIntegrationTest extends BookedEntryIntegrationTest {
    @Autowired GoStrictEmailOtpPolicy strict;
    @Autowired GoEmailOtpRepository goOtp;
    UUID login;
    @BeforeEach void identity(){
        login=UUID.randomUUID();
        jdbc.update("INSERT INTO auth_sessions(id,user_id,family_id,portal,refresh_token_hash,device_label,expires_at) VALUES(?,?,?,'GO',?,'synthetic',?)",
                login,driver,UUID.randomUUID(),UUID.randomUUID().toString(),Timestamp.from(NOW.plusSeconds(3600)));
        jdbc.update("INSERT INTO otp_codes(user_id,destination,purpose,code_hash,expires_at,used_at) VALUES(?,?,'EMAIL_VERIFIED','synthetic',?,?)",
                driver,driver+"@example.invalid",Timestamp.from(NOW),Timestamp.from(NOW.minusSeconds(1)));

    }
    private void goPrincipal(){
        var p=new SmartParkPrincipal(driver,"SYNTHETIC",RoleName.DRIVER.portalType(),login,List.of(new SmartParkPrincipal.RoleGrant(RoleName.DRIVER,null)));
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(p,null,List.of()));
    }
    private WalkInEntryQrService qrAt(Instant at){return new WalkInEntryQrService(jdbc,manager,auth,strict,goOtp,Clock.fixed(at,ZoneOffset.UTC));}
    private WalkInAdmissionService admission(Instant at){
        var clock=Clock.fixed(at,ZoneOffset.UTC);
        return new WalkInAdmissionService(jdbc,manager,auth,new WalkInPricingService(jdbc,manager,auth,catalog,quotes,clock),audit,qrAt(at));
    }
    private String issue(){
        jdbc.update("UPDATE lot_capacities SET capacity=3 WHERE lot_id=?",lot);
        goPrincipal();String token=qrAt(NOW).issue(lot).qrToken();principal(guard,RoleName.GUARD,lot);return token;
    }
    private WalkInAdmissionService.Command cmd(boolean physical){
        return new WalkInAdmissionService.Command(UUID.randomUUID(),gate,actual,"CAR",physical,WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null);
    }
    private void unused(){assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND used_at IS NULL AND revoked_at IS NULL",driver)).isEqualTo(1);}
    @Test void borrowedPlateIdentityOnlyAtomicAndExactRetry(){
        UUID borrowed=UUID.randomUUID();jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type) VALUES(?,?,?,'CAR')",borrowed,otherUser,actual);
        String token=issue();assertThat(token).startsWith("SP-WALK-IN-ENTRY-");
        assertThat(qrAt(NOW).verify(lot,token).lotId()).isEqualTo(lot);unused();
        var command=cmd(true);var first=admission(NOW).recordVerifiedConfirmed(lot,command,token);
        assertThat(first.totalFee()).isNull();assertThat(first.paymentAuthorized()).isFalse();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND user_id=? AND vehicle_id IS NULL AND plate_normalized=? AND pricing_status='PENDING_CALCULATION'",first.sessionId(),driver,actual)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE token_hash=? AND used_session_id=? AND used_at IS NOT NULL",TokenHasher.sha256Hex(token),first.sessionId())).isEqualTo(1);
        assertThat(admission(NOW.plusSeconds(90)).recordVerifiedConfirmed(lot,command,token).idempotentReplay()).isTrue();
        reject(()->qrAt(NOW).verify(lot,token),ErrorCode.QR_INVALID);
        reject(()->admission(NOW).recordConfirmed(lot,command),ErrorCode.IDEMPOTENCY_CONFLICT);
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();
    }
    @Test void refreshExpiryPrefixesAndWrongLot(){
        String old=issue();String token=issue();
        reject(()->qrAt(NOW).verify(lot,old),ErrorCode.QR_INVALID);
        reject(()->qrAt(NOW).verify(lot,raw),ErrorCode.QR_INVALID);
        reject(()->qrAt(NOW).verify(lot,"SP-QR-"+TokenHasher.generateOpaqueToken()),ErrorCode.QR_INVALID);
        principal(otherUser,RoleName.OWNER,other);reject(()->qrAt(NOW).verify(other,token),ErrorCode.QR_INVALID);
        principal(guard,RoleName.GUARD,lot);
        assertThat(qrAt(NOW.plusSeconds(60).minusNanos(1000)).verify(lot,token).expiresAt()).isEqualTo(NOW.plusSeconds(60));
        reject(()->qrAt(NOW.plusSeconds(60)).verify(lot,token),ErrorCode.QR_EXPIRED);
        unused();
    }
    @Test void staleSessionAndRoleAndEmailDenied(){
        String token=issue();
        jdbc.update("UPDATE auth_sessions SET revoked_at=? WHERE id=?",Timestamp.from(NOW),login);
        reject(()->qrAt(NOW).verify(lot,token),ErrorCode.QR_INVALID);
        jdbc.update("UPDATE auth_sessions SET revoked_at=NULL WHERE id=?",login);
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=?",driver);
        reject(()->qrAt(NOW).verify(lot,token),ErrorCode.QR_INVALID);
        jdbc.update("UPDATE user_roles SET status='ACTIVE' WHERE user_id=?",driver);
        jdbc.update("UPDATE users SET email=? WHERE id=?",UUID.randomUUID()+"@example.invalid",driver);
        reject(()->qrAt(NOW).verify(lot,token),ErrorCode.QR_INVALID);unused();
    }
    @Test void physicalTheftAndCapacityFailureDontUseIdentity(){
        String token=issue();
        reject(()->admission(NOW).recordVerifiedConfirmed(lot,cmd(false),token),ErrorCode.VALIDATION_ERROR);
        UUID borrowed=UUID.randomUUID();jdbc.update("INSERT INTO vehicles(id,owner_user_id,plate_normalized,vehicle_type,theft_locked) VALUES(?,?,?,'CAR',true)",borrowed,otherUser,actual);
        reject(()->admission(NOW).recordVerifiedConfirmed(lot,cmd(true),token),ErrorCode.FORBIDDEN);
        jdbc.update("UPDATE vehicles SET theft_locked=false WHERE id=?",borrowed);
        jdbc.update("UPDATE lot_capacities SET capacity=1 WHERE lot_id=?",lot);
        reject(()->admission(NOW).recordVerifiedConfirmed(lot,cmd(true),token),ErrorCode.CAPACITY_FULL);
        unused();assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
    @Test void postConsumeAuditFailureRollsBackAndRetryWorks(){
        String token=issue();
        var failing=new com.smartpark.modules.audit.service.AuditService(null,Clock.fixed(NOW,ZoneOffset.UTC)){
            @Override public void record(UUID actor,UUID scope,String action,String entity,UUID id,Map<String,Object> before,Map<String,Object> after,String reason){
                throw new IllegalStateException("Synthetic audit failure");
            }
        };
        var service=new WalkInAdmissionService(jdbc,manager,auth,
                new WalkInPricingService(jdbc,manager,auth,catalog,quotes,Clock.fixed(NOW,ZoneOffset.UTC)),failing,qrAt(NOW));
        var command=cmd(true);
        assertThatThrownBy(()->service.recordVerifiedConfirmed(lot,command,token)).isInstanceOf(IllegalStateException.class);
        unused();assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        assertThat(admission(NOW).recordVerifiedConfirmed(lot,command,token).sessionId()).isNotNull();
    }
    @Test void twoDifferentActualPlatesSameIdentityTokenOnlyOneAdmission()throws Exception{
        String token=issue();
        String second="X"+UUID.randomUUID().toString().replace("-","").substring(0,10).toUpperCase(Locale.ROOT);
        var one=cmd(true);var two=new WalkInAdmissionService.Command(UUID.randomUUID(),gate,second,"CAR",true,WalkInAdmissionService.EvidenceState.PENDING_UPLOAD,null);
        var pool=java.util.concurrent.Executors.newFixedThreadPool(2);
        var start=new java.util.concurrent.CountDownLatch(1);
        java.util.function.Function<WalkInAdmissionService.Command,java.util.concurrent.Callable<Boolean>> run=c->()->{
            principal(guard,RoleName.GUARD,lot);
            try{
                start.await();admission(NOW).recordVerifiedConfirmed(lot,c,token);return true;
            }catch(com.smartpark.common.api.ApiException e){
                assertThat(e.errorCode()).isIn(ErrorCode.VERSION_CONFLICT,ErrorCode.QR_INVALID);return false;
            }finally{clear();}
        };
        try{
            var a=pool.submit(run.apply(one));var b=pool.submit(run.apply(two));start.countDown();
            assertThat(List.of(a.get(10,java.util.concurrent.TimeUnit.SECONDS),b.get(10,java.util.concurrent.TimeUnit.SECONDS))).containsExactlyInAnyOrder(true,false);
        }finally{pool.shutdownNow();}
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=? AND user_id=?",lot,driver)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND used_session_id IS NOT NULL",driver)).isEqualTo(1);
    }
    @Test void noEmailOrStaleAuthenticationCannotIssue(){
        goPrincipal();jdbc.update("DELETE FROM otp_codes WHERE user_id=?",driver);
        reject(()->qrAt(NOW).issue(lot),ErrorCode.QR_INVALID);
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=?",driver)).isZero();
    }
    @Test void strictGoFactorCannotBeBypassedByOldSession(){
        var required=org.mockito.Mockito.mock(GoStrictEmailOtpPolicy.class);
        org.mockito.Mockito.when(required.required()).thenReturn(true);
        var enforced=new WalkInEntryQrService(jdbc,manager,auth,required,goOtp,Clock.fixed(NOW,ZoneOffset.UTC));
        goPrincipal();reject(()->enforced.issue(lot),ErrorCode.QR_INVALID);
        login=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO auth_sessions(id,user_id,family_id,portal,refresh_token_hash,device_label,expires_at,go_password_email_verified)
                VALUES(?,?,?,'GO',?,'synthetic',?,true)
                """,login,driver,UUID.randomUUID(),UUID.randomUUID().toString(),Timestamp.from(NOW.plusSeconds(3600)));
        goPrincipal();assertThat(enforced.issue(lot).qrToken()).startsWith("SP-WALK-IN-ENTRY-");
    }
}