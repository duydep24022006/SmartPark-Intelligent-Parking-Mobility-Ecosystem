package com.smartpark.modules.parking.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.SmartParkPrincipal;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;

/** Actual loopback HTTP server thread, never reuses a direct-service test principal. */
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
class PartnerHandoverHttpIntegrationTest extends BookedEntryIntegrationTest {
    @LocalServerPort int port;
    @Autowired JwtService jwt;
    @Autowired ObjectMapper mapper;
    private final HttpClient client=HttpClient.newHttpClient();
    private String path(UUID lotId){return "/api/v1/partner/lots/"+lotId+"/handover";}
    private String token(UUID actor,RoleName role,UUID scope){
        UUID sid=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO auth_sessions(id,user_id,family_id,portal,refresh_token_hash,device_label,expires_at)
                VALUES(?,?,?,?,?,'synthetic test',?)
                """,sid,actor,UUID.randomUUID(),role.portalType().name(),sid.toString(),Timestamp.from(Instant.now().plusSeconds(600)));
        return jwt.issueAccessToken(new SmartParkPrincipal(actor,"SYNTHETIC",role.portalType(),sid,
                List.of(new SmartParkPrincipal.RoleGrant(role,scope))));
    }
    private HttpResponse<String> call(String method,String path,String token,int expected) throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path))
                .method(method,HttpRequest.BodyPublishers.noBody());
        if(token!=null)request.header("Authorization","Bearer "+token);
        var result=client.send(request.build(),HttpResponse.BodyHandlers.ofString());
        assertThat(result.statusCode()).as("%s %s",method,path).isEqualTo(expected);
        assertThat(result.headers().firstValue("Cache-Control").orElse("")).contains("no-store");
        assertThat(result.headers().allValues("Set-Cookie")).isEmpty();
        return result;
    }
    @Test void getIsPrivateScopedAndTruthful() throws Exception {
        UUID pending=entry.recordConfirmed(lot,normal()).sessionId();
        String guardToken=token(guard,RoleName.GUARD,lot);
        call("GET",path(lot),null,401);
        JsonNode response=mapper.readTree(call("GET",path(lot),guardToken,200).body());
        assertThat(response.path("lotId").asText()).isEqualTo(lot.toString());
        assertThat(response.at("/presence/pendingPrice").asLong()).isEqualTo(1);
        assertThat(response.at("/presence/paidWaitingExit").asLong()).isZero();
        assertThat(response.at("/attention/0/sessionId").asText()).isEqualTo(pending.toString());
        assertThat(response.at("/attention/0/recordedFeeVnd").isNull()).isTrue();
        assertThat(response.at("/ownShift/state").asText()).isEqualTo("NO_OPEN_SHIFT");
        assertThat(response.at("/ownShift/openingCashVnd").isNull()).isTrue();
        assertThat(response.path("lotRecordedOpenShiftCount").isNull()).isTrue();
        assertThat(response.at("/exceptions/completeQueue").asBoolean()).isFalse();
        assertThat(count("SELECT count(*) FROM shifts WHERE lot_id=?",lot)).isZero();
        assertThat(count("SELECT count(*) FROM payments WHERE session_id=?",pending)).isZero();
        call("GET",path(other),guardToken,403);
        call("GET",path(lot),null,401);
        call("GET",path(lot),token(driver,RoleName.DRIVER,null),403);
        call("GET",path(lot),token(otherUser,RoleName.OWNER,lot),403);
        call("GET","/api/v1/partner/lots/not-a-uuid/handover",guardToken,422);
        call("POST",path(lot),guardToken,405);
        call("HEAD",path(lot),guardToken,405);
        call("GET",path(lot)+"?actorId="+otherUser,guardToken,422);
        call("GET","/api/v1/partner/lots/1-1-1-1-1/handover",guardToken,422);
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'MANAGER')",otherUser,lot);
        jdbc.update("INSERT INTO shifts(lot_id,guard_id) VALUES(?,?)",lot,guard);
        var managerView=mapper.readTree(call("GET",path(lot),token(otherUser,RoleName.MANAGER,lot),200).body());
        assertThat(managerView.path("lotRecordedOpenShiftCount").asLong()).isEqualTo(1);
        assertThat(managerView.at("/ownShift/state").asText()).isEqualTo("NO_OPEN_SHIFT");
        jdbc.update("UPDATE user_roles SET status='REVOKED' WHERE user_id=? AND lot_id=?",guard,lot);
        call("GET",path(lot),guardToken,403);
        jdbc.update("UPDATE auth_sessions SET revoked_at=now() WHERE user_id=?",guard);
        call("GET",path(lot),guardToken,401);
    }
}
