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
    String estimatePath(UUID scope,UUID session){return "/api/v1/partner/lots/"+scope+"/sessions/"+session+"/walk-in-base-estimate";}
    JsonNode estimate(UUID scope,UUID session,String token,int expected)throws Exception{
        var result=mvc.perform(get(estimatePath(scope,session)).header("Authorization","Bearer "+token))
                .andExpect(status().is(expected)).andReturn();
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        return json(result);
    }
    @Test void ordinaryBaseEstimatePinsOwnerRateAndNeverCreatesPaymentOrExit()throws Exception{
        noCamera();String token=issueOrdinary();
        UUID session=UUID.fromString(submit(UUID.randomUUID().toString(),manual(token),201).path("sessionId").asText());
        var list=json(mvc.perform(get("/api/v1/partner/lots/"+lot+"/sessions").header("Authorization","Bearer "+guardToken))
                .andExpect(status().isOk()).andReturn());
        var row=list.get(0);
        assertThat(row.path("id").asText()).isEqualTo(session.toString());
        assertThat(row.path("walkInPricing").asBoolean()).isTrue();
        assertThat(row.has("ticketQrCode")&&row.get("ticketQrCode").isNull()).isTrue();
        assertThat(row.has("totalFee")&&row.get("totalFee").isNull()).isTrue();

        // Superseding a tariff must not retroactively change this actual admission pin.
        java.time.Instant later=java.time.Instant.now().plusSeconds(1);
        jdbc.update("UPDATE tariffs SET status='ARCHIVED',effective_to=? WHERE id=?",Timestamp.from(later),tariff);
        UUID newTariff=UUID.randomUUID();
        jdbc.update("INSERT INTO tariffs(id,lot_id,vehicle_type,version,status,effective_from) VALUES(?,?,'CAR',2,'PUBLISHED',?)",newTariff,lot,Timestamp.from(later));
        jdbc.update("INSERT INTO tariff_rules(tariff_id,rule_type,block_minutes,price) VALUES(?,'ELAPSED_BLOCK',30,9999)",newTariff);
        var value=estimate(lot,session,guardToken,200);
        assertThat(value.size()).isEqualTo(16);
        assertThat(value.path("lotId").asText()).isEqualTo(lot.toString());
        assertThat(value.path("sessionId").asText()).isEqualTo(session.toString());
        assertThat(value.path("tariffId").asText()).isEqualTo(tariff.toString());
        assertThat(value.path("tariffVersion").asInt()).isEqualTo(1);
        assertThat(value.path("blockPriceVnd").asLong()).isEqualTo(1234L);
        assertThat(value.path("baseAmountVnd").asLong()).isEqualTo(1234L);
        assertThat(java.time.Duration.between(java.time.Instant.parse(value.path("quoteAt").asText()),
                java.time.Instant.parse(value.path("expiresAt").asText())).toSeconds()).isEqualTo(300);
        assertThat(value.path("basis").asText()).isEqualTo("BASE_ONLY");
        assertThat(value.path("pricingStatus").asText()).isEqualTo("PENDING_CALCULATION");
        assertThat(value.has("totalFee")&&value.get("totalFee").isNull()).isTrue();
        assertThat(value.path("paymentAuthorized").asBoolean()).isFalse();
        assertThat(value.path("exitAuthorized").asBoolean()).isFalse();
        assertThat(value.toString()).doesNotContain(token,actualPlate,driver.toString());
        call("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/pay",guardToken,Map.of("exitPlate",actualPlate),409);
        call("/api/v1/partner/lots/"+lot+"/sessions/"+session+"/exit",guardToken,Map.of("exitPlate",actualPlate),409);
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE id=? AND pricing_status='PENDING_CALCULATION' AND base_fee=0 AND total_fee=0 AND paid_at IS NULL AND exit_at IS NULL",session)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",session)).isZero();
        assertThat(count("SELECT count(*) FROM wallet_transactions WHERE wallet_id=?",wallet)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();

        // Even an in-place rule change without a version bump is not silently repriced.
        jdbc.update("UPDATE tariff_rules SET price=4321 WHERE tariff_id=?",tariff);
        estimate(lot,session,guardToken,409);
    }
    @Test void estimateRejectsLegacyBookedForeignAndRevokedWithoutSideEffects()throws Exception{
        // The confirmed booked entry uses its own immutable lane, never the ordinary estimate.
        UUID booked=UUID.fromString(confirm(lot,guardToken,command(),201).path("sessionId").asText());
        estimate(lot,booked,guardToken,409);
        UUID legacy=UUID.randomUUID();
        jdbc.update("INSERT INTO parking_sessions(id,lot_id,plate_normalized,entry_gate_id,tariff_id,entry_at,base_fee,total_fee,vehicle_type) VALUES(?,?,?,?,?,?,30000,30000,'CAR')",
                legacy,lot,"LEG"+legacy.toString().replace("-","").substring(0,8).toUpperCase(Locale.ROOT),gate,tariff,Timestamp.from(now));
        estimate(lot,legacy,guardToken,409);
        var legacyList=json(mvc.perform(get("/api/v1/partner/lots/"+lot+"/sessions").header("Authorization","Bearer "+guardToken))
                .andExpect(status().isOk()).andReturn());
        JsonNode legacyRow=null;
        for(JsonNode item:legacyList)if(item.path("id").asText().equals(legacy.toString()))legacyRow=item;
        assertThat(legacyRow).isNotNull();assertThat(legacyRow.path("walkInPricing").asBoolean()).isFalse();
        assertThat(legacyRow.path("ticketQrCode").asText()).startsWith("SP-TKT-");
        estimate(other,booked,guardToken,403);
        estimate(lot,UUID.randomUUID(),guardToken,404);
        estimate(lot,booked,otherGuardToken,403);
        estimate(lot,booked,driverToken,403);
        mvc.perform(get(estimatePath(lot,booked)+"?unexpected=1").header("Authorization","Bearer "+guardToken))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(get(estimatePath(lot,booked)).header("Authorization","Bearer "+guardToken).content("x"))
                .andExpect(status().isUnprocessableEntity());
        mvc.perform(post(estimatePath(lot,booked)).header("Authorization","Bearer "+guardToken))
                .andExpect(status().isMethodNotAllowed());
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=?",guard);
        estimate(lot,booked,guardToken,403);
        assertThat(count("SELECT count(*) FROM payments WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM barrier_commands WHERE gate_id=?",gate)).isZero();
    }

}
