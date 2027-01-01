package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.TestPropertySource;
import java.sql.Timestamp;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"smartpark.parking.booked-entry.enabled=true","smartpark.parking.walk-in-entry.enabled=true"})
@TestPropertySource(properties="smartpark.test.walkin-entry-api=true")
class WalkInEntryApiIntegrationTest extends BookedEntryApiIntegrationTest {
    @BeforeEach void emailVerified(){
        jdbc.update("INSERT INTO otp_codes(user_id,destination,purpose,code_hash,expires_at,used_at) VALUES(?,?,'EMAIL_VERIFIED','synthetic',?,?)",
                driver,driver+"@example.invalid",Timestamp.from(now),Timestamp.from(now.minusSeconds(1)));
    }
    String ordinaryIssue(){return "/api/v1/me/lots/"+lot+"/walk-in-entry-qr";}
    String ordinaryVerify(UUID scope){return "/api/v1/partner/lots/"+scope+"/walk-in-entry-qr/verify";}
    String ordinaryConfirm(){return "/api/v1/partner/lots/"+lot+"/walk-in-entry/confirm";}
    String issueOrdinary()throws Exception{
        var result=call(ordinaryIssue(),driverToken,null,200);
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        return json(result).path("qrToken").asText();
    }
    Map<String,Object> manual(String token){
        return new HashMap<>(Map.of("entryQr",token,"gateId",gate.toString(),"actualPlate",actualPlate,
                "actualVehicleType","CAR","physicalConfirmed",true,"evidenceState","MISSING_MANUAL",
                "missingEvidenceReason","Synthetic lot has no camera"));
    }
    JsonNode submit(String key,Map<String,Object> body,int expected)throws Exception{
        var r=mvc.perform(post(ordinaryConfirm()).header("Authorization","Bearer "+guardToken).header("Idempotency-Key",key)
                .contentType("application/json").content(mapper.writeValueAsString(body)))
                .andExpect(status().is(expected)).andReturn();
        assertThat(r.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(r.getResponse().getContentAsString()).doesNotContain(String.valueOf(body.get("entryQr")));
        return json(r);
    }
    void noCamera(){
        jdbc.update("UPDATE lot_capacities SET capacity=3 WHERE lot_id=?",lot);
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
    }
    @Test void manualBorrowedPlateExactPendingResponseAndReplay()throws Exception{
        noCamera();String token=issueOrdinary();
        var verified=call(ordinaryVerify(lot),guardToken,Map.of("qrToken",token),200);
        assertThat(verified.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(json(verified).size()).isEqualTo(2);
        assertThat(verified.getResponse().getContentAsString()).doesNotContain(token,driver.toString(),actualPlate);
        String key=UUID.randomUUID().toString();var body=manual(token);
        var first=submit(key,body,201);
        assertThat(first.path("pricingStatus").asText()).isEqualTo("PENDING_CALCULATION");
        assertThat(first.has("totalFee")&&first.get("totalFee").isNull()).isTrue();
        assertThat(first.path("paymentAuthorized").asBoolean()).isFalse();
        assertThat(first.path("exitAuthorized").asBoolean()).isFalse();
        assertThat(first.path("idempotentReplay").asBoolean()).isFalse();
        UUID session=UUID.fromString(first.path("sessionId").asText());
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND user_id=? AND vehicle_id IS NULL AND plate_normalized=? AND paid_at IS NULL AND exit_at IS NULL",session,driver,actualPlate)).isEqualTo(1);
        assertThat(submit(key,body,200).path("idempotentReplay").asBoolean()).isTrue();
        body.put("actualPlate","X"+UUID.randomUUID().toString().substring(0,10).replace("-","").toUpperCase(Locale.ROOT));
        submit(key,body,409);
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();
    }
    @Test void photoEnabledMissingOrClientReadyNeverCreatesSession()throws Exception{
        jdbc.update("UPDATE lot_capacities SET capacity=3 WHERE lot_id=?",lot);
        String token=issueOrdinary();var body=manual(token);
        submit(UUID.randomUUID().toString(),body,409);
        jdbc.update("DELETE FROM lot_capabilities WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        submit(UUID.randomUUID().toString(),body,409);
        for(String state:List.of("READY","PENDING_UPLOAD")){
            body.put("evidenceState",state);submit(UUID.randomUUID().toString(),body,409);
        }
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND used_at IS NULL",driver)).isEqualTo(1);
    }
    @Test void strictPayloadPortalAndRateLimit()throws Exception{
        noCamera();String token=issueOrdinary();var body=manual(token);
        body.put("physicalConfirmed","true");submit(UUID.randomUUID().toString(),body,422);
        body.put("physicalConfirmed",true);body.put("evidenceId",UUID.randomUUID());submit(UUID.randomUUID().toString(),body,422);
        body.remove("evidenceId");submit("1-1-1-1-1",body,422);
        mvc.perform(post(ordinaryVerify(lot)).header("Authorization","Bearer "+guardToken)
                .contentType("application/json").content("{\"qrToken\":\""+token+"\",\"qrToken\":\""+token+"\"}"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post(ordinaryIssue()+"?unexpected=1").header("Authorization","Bearer "+driverToken)).andExpect(status().isUnprocessableEntity());
        call(ordinaryIssue(),guardToken,null,403);
        call(ordinaryVerify(lot),driverToken,Map.of("qrToken",token),403);
        call(ordinaryVerify(other),otherGuardToken,Map.of("qrToken",token),422);
        for(int i=0;i<9;i++)issueOrdinary();
        call(ordinaryIssue(),driverToken,null,429);
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=?",driver)).isEqualTo(10);
        assertThat(count("SELECT count(*) FROM walk_in_entry_qr_tokens WHERE user_id=? AND revoked_at IS NULL AND used_at IS NULL",driver)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
    }
    @Test void photoStorageAndCleanupFlagsRequired()throws Exception{
        String path="/api/v1/partner/lots/"+lot+"/gates/"+gate+"/walk-in-entry-evidence";
        mvc.perform(post(path).header("Authorization","Bearer "+guardToken)
                .header("Idempotency-Key",UUID.randomUUID().toString()).header("X-Actual-Plate",actualPlate)
                .header("X-Vehicle-Type","CAR").contentType("image/jpeg").content(new byte[]{1}))
                .andExpect(status().isServiceUnavailable());
        mvc.perform(get(path+"/"+UUID.randomUUID()).header("Authorization","Bearer "+guardToken))
                .andExpect(status().isServiceUnavailable());
    }
    @Test void gateDirectoryPhotoRequiredButStorageOffCannotOfferNoCamera()throws Exception{
        String path="/api/v1/partner/lots/"+lot+"/walk-in-entry/gates";
        var response=mvc.perform(get(path).header("Authorization","Bearer "+guardToken)).andExpect(status().isOk()).andReturn();
        var result=json(response);assertThat(result.path("photoMode").asText()).isEqualTo("PHOTO_UNAVAILABLE");
        assertThat(result.path("entryConfigured").asBoolean()).isFalse();
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        response=mvc.perform(get(path).header("Authorization","Bearer "+guardToken)).andExpect(status().isOk()).andReturn();
        assertThat(json(response).path("photoMode").asText()).isEqualTo("NO_CAMERA");
        assertThat(json(response).path("entryConfigured").asBoolean()).isTrue();
    }
}
