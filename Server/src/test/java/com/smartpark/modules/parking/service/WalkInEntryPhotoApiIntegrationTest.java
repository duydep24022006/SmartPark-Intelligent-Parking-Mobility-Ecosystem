package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"smartpark.parking.booked-entry.enabled=true","smartpark.parking.walk-in-entry.enabled=true",
        "smartpark.gate-evidence.enabled=true","smartpark.gate-evidence.cleanup-enabled=true"})
@TestPropertySource(properties="smartpark.test.walkin-photo-api=true")
class WalkInEntryPhotoApiIntegrationTest extends BookedEntryApiIntegrationTest {
    @MockitoBean GateEvidenceStore store;
    Map<String,byte[]> objects=new ConcurrentHashMap<>();
    boolean brokenRead;
    byte[] jpeg;
    @BeforeEach void storage()throws Exception{
        objects.clear();brokenRead=false;
        jpeg=GateEvidenceIntegrationTest.syntheticJpeg(java.awt.Color.BLUE);
        doAnswer(a->{objects.putIfAbsent(a.getArgument(0),((byte[])a.getArgument(1)).clone());return null;}).when(store).putIfAbsent(anyString(),any());
        when(store.read(anyString())).thenAnswer(a->brokenRead?Optional.of(new byte[]{1}):Optional.ofNullable(objects.get(a.getArgument(0))));
        doAnswer(a->{objects.remove(a.getArgument(0));return null;}).when(store).delete(anyString());
        jdbc.update("INSERT INTO otp_codes(user_id,destination,purpose,code_hash,expires_at,used_at) VALUES(?,?,'EMAIL_VERIFIED','synthetic',?,?)",
                driver,driver+"@example.invalid",Timestamp.from(now),Timestamp.from(now.minusSeconds(1)));
        jdbc.update("UPDATE lot_capacities SET capacity=3 WHERE lot_id=?",lot);
    }
    String stagePath(){return "/api/v1/partner/lots/"+lot+"/gates/"+gate+"/walk-in-entry-evidence";}
    String photoConfirmPath(){return "/api/v1/partner/lots/"+lot+"/walk-in-entry/confirm";}
    String issueOrdinary()throws Exception{return json(call("/api/v1/me/lots/"+lot+"/walk-in-entry-qr",driverToken,null,200)).path("qrToken").asText();}
    JsonNode stage(UUID request,byte[] bytes,String plate,int expected)throws Exception{
        var result=mvc.perform(post(stagePath()).header("Authorization","Bearer "+guardToken)
                .header("Idempotency-Key",request.toString()).header("X-Actual-Plate",plate).header("X-Vehicle-Type","CAR")
                .contentType("image/jpeg").content(bytes)).andExpect(status().is(expected)).andReturn();
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        return json(result);
    }
    JsonNode state(UUID request,String jwt,int expected)throws Exception{
        var result=mvc.perform(get(stagePath()+"/"+request).header("Authorization","Bearer "+jwt))
                .andExpect(status().is(expected)).andReturn();
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        return json(result);
    }
    Map<String,Object> photo(String token,UUID claim){
        return new HashMap<>(Map.of("entryQr",token,"gateId",gate.toString(),"actualPlate",actualPlate,"actualVehicleType","CAR",
                "physicalConfirmed",true,"evidenceState","VERIFIED_CAPTURE","evidenceClaimId",claim.toString()));
    }
    JsonNode submit(UUID request,Map<String,Object> body,int expected)throws Exception{
        var result=mvc.perform(post(photoConfirmPath()).header("Authorization","Bearer "+guardToken).header("Idempotency-Key",request.toString())
                .contentType("application/json").content(mapper.writeValueAsString(body))).andExpect(status().is(expected)).andReturn();
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(result.getResponse().getContentAsString()).doesNotContain(String.valueOf(body.get("entryQr")));
        return json(result);
    }
    @Test void actualCameraClaimAndBorrowedPlateVerifiedConfirmExactResponseAndReplay()throws Exception{
        UUID request=UUID.randomUUID();var staged=stage(request,jpeg,actualPlate,200);
        assertThat(staged.size()).isEqualTo(4);
        assertThat(staged.path("state").asText()).isEqualTo("READY_FOR_CONFIRMATION");
        UUID claim=UUID.fromString(staged.path("claimId").asText());
        assertThat(staged.toString()).doesNotContain(actualPlate,guard.toString(),"gate-v1");
        assertThat(state(request,guardToken,200)).isEqualTo(staged);
        assertThat(count("SELECT count(*) FROM images WHERE id=?",claim)).isZero();
        String token=issueOrdinary();var body=photo(token,claim);
        var response=submit(request,body,201);
        assertThat(response.size()).isEqualTo(15);assertThat(response.path("evidenceClaimId").asText()).isEqualTo(claim.toString());
        assertThat(response.path("evidenceState").asText()).isEqualTo("VERIFIED_CAPTURE");
        assertThat(response.path("pricingStatus").asText()).isEqualTo("PENDING_CALCULATION");
        assertThat(response.has("totalFee")&&response.get("totalFee").isNull()).isTrue();
        assertThat(response.path("paymentAuthorized").asBoolean()).isFalse();assertThat(response.path("exitAuthorized").asBoolean()).isFalse();
        UUID session=UUID.fromString(response.path("sessionId").asText());
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND user_id=? AND vehicle_id IS NULL AND plate_normalized=?",session,driver,actualPlate)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM gate_evidence WHERE image_id=? AND session_id=? AND state='READY'",claim,session)).isEqualTo(1);
        assertThat(state(request,guardToken,200).path("state").asText()).isEqualTo("ATTACHED");
        assertThat(submit(request,body,200).path("idempotentReplay").asBoolean()).isTrue();
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();
    }
    @Test void failedSaveStaysAwaitingAndCannotConfirmUntilExactRetry()throws Exception{
        UUID request=UUID.randomUUID();brokenRead=true;stage(request,jpeg,actualPlate,503);
        var pending=state(request,guardToken,200);assertThat(pending.path("state").asText()).isEqualTo("AWAITING_STORAGE");
        UUID claim=UUID.fromString(pending.path("claimId").asText());String token=issueOrdinary();
        submit(request,photo(token,claim),503);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        // Disposable fixture expires only the retry lease, not the claim.
        jdbc.update("UPDATE walk_in_entry_evidence_claims SET lease_until=? WHERE image_id=?",Timestamp.from(Instant.now().minusSeconds(1)),claim);
        brokenRead=false;
        assertThat(stage(request,jpeg,actualPlate,200).path("claimId").asText()).isEqualTo(claim.toString());
        assertThat(state(request,guardToken,200).path("state").asText()).isEqualTo("READY_FOR_CONFIRMATION");
        assertThat(submit(request,photo(token,claim),201).path("evidenceClaimId").asText()).isEqualTo(claim.toString());
    }
    @Test void wrongScopePayloadExpiryAndManualBypassRejected()throws Exception{
        UUID request=UUID.randomUUID();UUID claim=UUID.fromString(stage(request,jpeg,actualPlate,200).path("claimId").asText());
        String sameLotOther=login(UUID.randomUUID(),"GUARD",lot,"PARTNER");
        state(request,sameLotOther,404);state(request,otherGuardToken,403);
        stage(UUID.randomUUID(),new byte[524289],actualPlate,422);
        stage(UUID.randomUUID(),jpeg,"lower-case",422);
        String token=issueOrdinary();var body=photo(token,claim);
        submit(UUID.randomUUID(),body,503);
        body.put("actualPlate","DIFFERENT123");submit(request,body,503);
        body.put("actualPlate",actualPlate);body.put("missingEvidenceReason","not ready");submit(request,body,422);
        body.remove("missingEvidenceReason");body.put("physicalConfirmed","true");submit(request,body,422);
        body.put("physicalConfirmed",true);
        jdbc.update("UPDATE walk_in_entry_evidence_claims SET captured_at=?,expires_at=?,verified_at=? WHERE image_id=?",
                Timestamp.from(now.minusSeconds(901)),Timestamp.from(now.minusSeconds(1)),Timestamp.from(now.minusSeconds(900)),claim);
        assertThat(state(request,guardToken,200).path("state").asText()).isEqualTo("EXPIRED");
        submit(request,body,503);
        body.remove("evidenceClaimId");body.put("evidenceState","MISSING_MANUAL");body.put("missingEvidenceReason","Camera failed");
        submit(request,body,409);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
}
