package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"smartpark.parking.booked-entry.enabled=true","smartpark.parking.walk-in-entry.enabled=true",
        "smartpark.gate-evidence.enabled=true","smartpark.gate-evidence.cleanup-enabled=true"})
@TestPropertySource(properties="smartpark.test.walkin-gate-directory=true")
class WalkInGateDirectoryIntegrationTest extends BookedEntryApiIntegrationTest {
    @MockitoBean GateEvidenceStore store;
    String directory(UUID scope){return "/api/v1/partner/lots/"+scope+"/walk-in-entry/gates";}
    JsonNode read(UUID scope,String jwt,int expected)throws Exception{
        var result=mvc.perform(get(directory(scope)).header("Authorization","Bearer "+jwt))
                .andExpect(status().is(expected)).andReturn();
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        return json(result);
    }
    @Test void actualActiveEntryAndBothGateIdsNoExitOrForeignAndExplicitCameraPolicy()throws Exception{
        UUID both=UUID.randomUUID(),maintenance=UUID.randomUUID();
        jdbc.update("INSERT INTO gates(id,lot_id,code,direction,status) VALUES(?,?,'BOTH','BOTH','ACTIVE'),(?,?,'MAINT','ENTRY','MAINTENANCE')",both,lot,maintenance,lot);
        jdbc.update("INSERT INTO lot_capabilities(lot_id,capability,enabled) VALUES(?,'ALPR',true)",lot);
        var result=read(lot,guardToken,200);
        assertThat(result.size()).isEqualTo(5);assertThat(result.path("lotId").asText()).isEqualTo(lot.toString());
        assertThat(result.path("entryConfigured").asBoolean()).isTrue();
        assertThat(result.path("photoMode").asText()).isEqualTo("PHOTO_REQUIRED");
        assertThat(result.path("ocrConfigured").asBoolean()).isTrue();
        assertThat(result.path("gates").size()).isEqualTo(2);
        assertThat(result.path("gates").toString()).contains(gate.toString(),both.toString()).doesNotContain(otherGate.toString(),maintenance.toString());
        jdbc.update("UPDATE lot_capabilities SET enabled=false WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        result=read(lot,guardToken,200);
        assertThat(result.path("photoMode").asText()).isEqualTo("NO_CAMERA");
        assertThat(result.path("entryConfigured").asBoolean()).isTrue();assertThat(result.path("ocrConfigured").asBoolean()).isFalse();
        jdbc.update("DELETE FROM lot_capabilities WHERE lot_id=? AND capability='PHOTO_CAPTURE'",lot);
        result=read(lot,guardToken,200);
        assertThat(result.path("photoMode").asText()).isEqualTo("UNKNOWN");assertThat(result.path("entryConfigured").asBoolean()).isFalse();
        assertThat(count("SELECT count(*) FROM parking_sessions WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM walk_in_entry_evidence_claims WHERE lot_id=?",lot)).isZero();
        org.mockito.Mockito.verifyNoInteractions(store);
    }
    @Test void wrongPortalLotRevokedAndNoActiveGateDenyWithoutFallback()throws Exception{
        read(lot,driverToken,403);read(lot,otherGuardToken,403);
        jdbc.update("UPDATE gates SET status='INACTIVE' WHERE lot_id=?",lot);
        var result=read(lot,guardToken,200);
        assertThat(result.path("gates").size()).isZero();assertThat(result.path("entryConfigured").asBoolean()).isFalse();
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=?",guard);
        read(lot,guardToken,403);
        org.mockito.Mockito.verifyNoInteractions(store);
    }
}
