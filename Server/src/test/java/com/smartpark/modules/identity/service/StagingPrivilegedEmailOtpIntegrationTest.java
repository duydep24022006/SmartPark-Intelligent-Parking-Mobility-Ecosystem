package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.security.TotpService;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"prod","staging"})
class StagingPrivilegedEmailOtpIntegrationTest {
    private static final UUID ADMIN=UUID.fromString("10000000-0000-0000-0000-000000000001");
    private static final UUID GUARD=UUID.fromString("10000000-0000-0000-0000-000000000002");
    private static final UUID OWNER=UUID.fromString("10000000-0000-0000-0000-000000000003");
    private static final UUID DRIVER=UUID.fromString("10000000-0000-0000-0000-000000000004");
    private static final UUID DEMO=UUID.fromString("10000000-0000-0000-0000-000000000005");
    private static final String CONTROL="https://control.example.com",PARTNER="https://partner.example.com";
    private static final String STAGE_KEY=randomHex(),PASSWORD=UUID.randomUUID().toString()+"Aa1!";
    private static String randomHex(){return UUID.randomUUID().toString().replace("-","")+UUID.randomUUID().toString().replace("-","");}
    private static final String JWT_KEY=randomHex(), PIN_KEY=randomHex(), TOTP_KEY=randomHex(), OTP_KEY=randomHex();
    private static final String ADMIN_EMAIL=syntheticMappedEmail(),GUARD_EMAIL=syntheticMappedEmail(),OWNER_EMAIL=syntheticMappedEmail();
    // Policy requires a deliverable-format domain. example.com is IANA-reserved, and sender is always mocked.
    private static String syntheticMappedEmail(){return UUID.randomUUID()+"@example.com";}
    private static String syntheticPhone(int n){return String.format(Locale.ROOT,"%010d",n);}
    private static String randomTotpSeed(){
        String alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        return new java.security.SecureRandom().ints(32,0,alphabet.length()).collect(StringBuilder::new,
                (out,index)->out.append(alphabet.charAt(index)),StringBuilder::append).toString();
    }
    private static EmbeddedPostgres pg;
    @BeforeAll static void start() throws Exception {pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop() throws Exception {if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"");
        r.add("SMARTPARK_STAGING_ACCESS_TOKEN",()->STAGE_KEY);
        r.add("SMARTPARK_JWT_SECRET",()->JWT_KEY);
        r.add("SMARTPARK_PIN_PEPPER",()->PIN_KEY);
        r.add("SMARTPARK_TOTP_ENCRYPTION_KEY",()->TOTP_KEY);
        r.add("SMARTPARK_CORS_ALLOWED_ORIGINS",()->CONTROL+","+PARTNER+",https://go.example.com");
        r.add("SMARTPARK_EMAIL_OTP_ENABLED",()->"true");
        r.add("SMARTPARK_EMAIL_OTP_HASH_KEY",()->OTP_KEY);
        r.add("SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED",()->"true");
        r.add("SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ACCOUNTS",()->"CONTROL:"+ADMIN+":"+ADMIN_EMAIL+";PARTNER:"+GUARD+":"+GUARD_EMAIL+";PARTNER:"+OWNER+":"+OWNER_EMAIL);
        r.add("SMARTPARK_STAGING_CONTROL_EMAIL_OTP_ALLOWED_ORIGINS",()->CONTROL);
        r.add("SMARTPARK_STAGING_PARTNER_EMAIL_OTP_ALLOWED_ORIGINS",()->PARTNER);
        r.add("SMARTPARK_BOOTSTRAP_ADMIN_ENABLED",()->"false");
    }

    static final class MutableClock extends Clock {
        private final AtomicReference<Instant> now=new AtomicReference<>(Instant.now());
        void advance(long seconds){now.updateAndGet(t->t.plusSeconds(seconds));}
        @Override public ZoneId getZone(){return ZoneOffset.UTC;}
        @Override public Clock withZone(ZoneId zone){return this;}
        @Override public Instant instant(){return now.get();}
    }
    @TestConfiguration static class TimeConfig {
        @Bean @Primary MutableClock syntheticClock(){return new MutableClock();}
    }
    @Autowired MutableClock clock;
    @Autowired MockMvc mvc;@Autowired JdbcTemplate jdbc;@Autowired ObjectMapper mapper;
    @Autowired PasswordEncoder passwords;@Autowired TotpService totp;
    @MockitoBean EmailOtpSender sender;
    private final Map<UUID,String> codes=new ConcurrentHashMap<>();
    private final AtomicInteger peer=new AtomicInteger();
    private UUID lot;
    private String encryptedTotp;
    private String totpSeed;
    @BeforeEach void fixture(){
        clock.advance(120);
        jdbc.execute("TRUNCATE users,lots,audit_logs,otp_codes RESTART IDENTITY CASCADE");
        codes.clear();
        when(sender.send(any(),anyString(),anyString())).thenAnswer(a->{codes.put(a.getArgument(0),a.getArgument(2));return true;});
        lot=UUID.randomUUID();String hash=passwords.encode(PASSWORD);
        totpSeed=randomTotpSeed(); encryptedTotp=totp.encryptSecret(totpSeed);
        jdbc.update("""
            INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,two_fa_enabled,two_fa_secret_hash)
            VALUES(?,?,?,'SP-STAGE-1','Synthetic admin',?,TRUE,?),
                  (?,?,?,'SP-STAGE-2','Synthetic guard',?,FALSE,NULL),
                  (?,?,?,'SP-STAGE-3','Synthetic owner',?,FALSE,NULL),
                  (?,'driver@example.invalid',?,'SP-STAGE-4','Synthetic driver',?,FALSE,NULL),
                  (?,'demo@example.invalid',?,'SP-STAGE-5','Synthetic unmapped guard',?,FALSE,NULL)
            """,ADMIN,ADMIN_EMAIL,syntheticPhone(1),hash,encryptedTotp,GUARD,GUARD_EMAIL,syntheticPhone(2),hash,OWNER,OWNER_EMAIL,syntheticPhone(3),hash,DRIVER,syntheticPhone(4),hash,DEMO,syntheticPhone(5),hash);
        jdbc.update("INSERT INTO lots(id,name,address,latitude,longitude) VALUES(?,'Synthetic lot','Synthetic address',0,0)",lot);
        jdbc.update("""
            INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,NULL,'SYS_ADMIN'),(?,?,'GUARD'),(?,?,'OWNER'),(?,NULL,'DRIVER'),(?,?,'GUARD')
            """,ADMIN,GUARD,lot,OWNER,lot,DRIVER,DEMO,lot);
    }

    private String path(String portal,String step){return "/api/v1/auth/"+portal+"/email-otp/"+step;}
    private MvcResult call(String portal,String step,Map<String,?> body,String origin,String site,boolean perimeter)throws Exception{
        var req=post(path(portal,step)).contentType("application/json").content(mapper.writeValueAsString(body))
                .with(r->{r.setRemoteAddr("192.0.2."+((peer.incrementAndGet()%240)+1));return r;});
        if(perimeter)req.header("X-SmartPark-Staging-Key",STAGE_KEY);
        if(origin!=null)req.header("Origin",origin);
        if(site!=null)req.header("Sec-Fetch-Site",site);
        return mvc.perform(req).andReturn();
    }
    private MvcResult call(String portal,String step,Map<String,?> body)throws Exception{
        return call(portal,step,body,portal.equals("control")?CONTROL:PARTNER,"same-origin",true);
    }
    private JsonNode json(MvcResult result)throws Exception{return mapper.readTree(result.getResponse().getContentAsString());}
    private UUID issue(String portal,String email,String password)throws Exception{
        var r=call(portal,"request",Map.of("email",email,"password",password));
        assertThat(r.getResponse().getStatus()).isEqualTo(202);
        assertThat(r.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(r.getResponse().getHeader("Set-Cookie")).isNull();
        var body=json(r);assertThat(body.get("status").asText()).isEqualTo("ACCEPTED");
        assertThat(body.get("expiresInSeconds").asInt()).isEqualTo(300);
        assertThat(body.get("retryAfterSeconds").asInt()).isEqualTo(60);
        assertThat(body.has("accessToken")).isFalse();
        return UUID.fromString(body.get("challengeId").asText());
    }
    private String code(UUID challenge)throws Exception{
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
        while(System.nanoTime()<until){
            if(codes.containsKey(challenge)&&count("SELECT count(*) FROM otp_codes WHERE id=? AND used_at IS NULL",challenge)==1)return codes.get(challenge);
            Thread.sleep(25);
        }
        fail("Mock email challenge not activated");return "";
    }
    private MvcResult login(String portal,String email,String password,UUID challenge,String code)throws Exception{
        return call(portal,"login",Map.of("email",email,"password",password,"challengeId",challenge,"code",code,"deviceLabel","Synthetic local browser"));
    }
    private MvcResult legacy(String portal,String identifier,String password,String totpCode)throws Exception{
        var body=new HashMap<String,Object>();body.put("identifier",identifier);body.put("password",password);
        body.put("portal",portal.toUpperCase(Locale.ROOT));if(totpCode!=null)body.put("totpCode",totpCode);
        return mvc.perform(post("/api/v1/auth/login").contentType("application/json")
                .header("X-SmartPark-Staging-Key",STAGE_KEY).content(mapper.writeValueAsString(body))).andReturn();
    }
    private int count(String sql,Object...args){return jdbc.queryForObject(sql,Integer.class,args);}
    private static String wrong(String code){return String.format(Locale.ROOT,"%06d",(Integer.parseInt(code)+1)%1_000_000);}

    private String currentTotp()throws Exception {
        byte[] secret=TotpService.decodeBase32(totpSeed);
        var mac=javax.crypto.Mac.getInstance("HmacSHA1");
        mac.init(new javax.crypto.spec.SecretKeySpec(secret,"HmacSHA1"));
        byte[] hash=mac.doFinal(java.nio.ByteBuffer.allocate(8).putLong(clock.instant().getEpochSecond()/30).array());
        int offset=hash[hash.length-1]&15;
        int value=((hash[offset]&127)<<24)|((hash[offset+1]&255)<<16)|((hash[offset+2]&255)<<8)|(hash[offset+3]&255);
        return String.format(Locale.ROOT,"%06d",value%1_000_000);
    }
    @Test void controlPasswordThenEmailCreatesOnlyOneControlFamilyAndPreservesTotp()throws Exception{
        String authenticator=currentTotp();
        var blocked=legacy("control",ADMIN_EMAIL,PASSWORD,authenticator);
        assertThat(blocked.getResponse().getStatus()).isEqualTo(401);
        assertThat(json(blocked).get("code").asText()).isEqualTo("TWO_FA_REQUIRED");
        assertThat(totp.verifyCode(ADMIN,encryptedTotp,authenticator,clock.instant())).isTrue();
        UUID challenge=issue("control",ADMIN_EMAIL,PASSWORD);String code=code(challenge);
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
        assertThat(count("SELECT count(*) FROM otp_codes WHERE id=? AND purpose='EMAIL_CONTROL_LOGIN' AND code_hash<>?",challenge,code)).isEqualTo(1);
        var success=login("control",ADMIN_EMAIL,PASSWORD,challenge,code);
        assertThat(success.getResponse().getStatus()).isEqualTo(200);
        assertThat(success.getResponse().getHeader("Set-Cookie")).contains("HttpOnly","Secure","SameSite=Lax");
        assertThat(success.getResponse().getHeader("Cache-Control")).contains("no-store");
        var body=json(success);assertThat(body.get("portal").asText()).isEqualTo("CONTROL");
        assertThat(body.get("userId").asText()).isEqualTo(ADMIN.toString());
        assertThat(body.get("roles").get(0).get("role").asText()).isEqualTo("SYS_ADMIN");
        assertThat(count("SELECT count(*) FROM auth_sessions WHERE user_id=? AND portal='CONTROL'",ADMIN)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE actor_id=? AND action='STAGING_EMAIL_OTP_LOGIN'",ADMIN)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM users WHERE id=? AND two_fa_enabled AND two_fa_secret_hash=?",ADMIN,encryptedTotp)).isEqualTo(1);
        assertThat(login("control",ADMIN_EMAIL,PASSWORD,challenge,code).getResponse().getStatus()).isEqualTo(401);
        assertThat(count("SELECT count(*) FROM auth_sessions")).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM otp_codes WHERE purpose='EMAIL_VERIFIED'")).isZero();
    }

    @Test void partnerMappedLegacyIdentifiersCannotBypassAndUnmappedDemoRemainsExisting()throws Exception{
        for(String identifier:List.of(GUARD_EMAIL,syntheticPhone(2),"SP-STAGE-2")){
            var blocked=legacy("partner",identifier,PASSWORD,null);
            assertThat(blocked.getResponse().getStatus()).isEqualTo(401);
            assertThat(json(blocked).get("code").asText()).isEqualTo("TWO_FA_REQUIRED");
            assertThat(blocked.getResponse().getHeader("Set-Cookie")).isNull();
        }
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
        UUID challenge=issue("partner",GUARD_EMAIL,PASSWORD);String otp=code(challenge);
        var result=login("partner",GUARD_EMAIL,PASSWORD,challenge,otp);
        assertThat(result.getResponse().getStatus()).isEqualTo(200);
        assertThat(json(result).get("roles").get(0).get("role").asText()).isEqualTo("GUARD");
        assertThat(json(result).get("roles").get(0).get("lotId").asText()).isEqualTo(lot.toString());
        assertThat(legacy("partner","demo@example.invalid",PASSWORD,null).getResponse().getStatus()).isEqualTo(200);
        assertThat(legacy("go","driver@example.invalid",PASSWORD,null).getResponse().getStatus()).isEqualTo(200);
        assertThat(count("SELECT count(*) FROM auth_sessions")).isEqualTo(3);
    }

    @Test void unknownWrongPasswordUnmappedWrongPortalAndLockedAreGenericNoMail()throws Exception{
        issue("control","missing@example.invalid",PASSWORD);
        issue("control",ADMIN_EMAIL,UUID.randomUUID().toString());
        issue("control",GUARD_EMAIL,PASSWORD);
        issue("partner","driver@example.invalid",PASSWORD);
        issue("partner","demo@example.invalid",PASSWORD);
        assertThat(count("SELECT failed_login_count FROM users WHERE id=?",ADMIN)).isEqualTo(1);
        for(int n=0;n<4;n++)issue("control",ADMIN_EMAIL,UUID.randomUUID().toString());
        assertThat(count("SELECT failed_login_count FROM users WHERE id=?",ADMIN)).isEqualTo(5);
        assertThat(count("SELECT count(*) FROM users WHERE id=? AND locked_until>?",ADMIN,java.sql.Timestamp.from(clock.instant()))).isEqualTo(1);
        issue("control",ADMIN_EMAIL,PASSWORD);
        verifyNoInteractions(sender);
        assertThat(count("SELECT count(*) FROM otp_codes")).isZero();
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
    }

    @Test void exactOriginAndPerimeterRequiredBeforeSending()throws Exception{
        var body=Map.of("email",ADMIN_EMAIL,"password",PASSWORD);
        for(String origin:List.of(PARTNER,"https://go.example.com","https://control.example.com.evil.example","null")){
            assertThat(call("control","request",body,origin,"same-origin",true).getResponse().getStatus()).isEqualTo(403);
        }
        assertThat(call("control","request",body,null,null,true).getResponse().getStatus()).isEqualTo(403);
        assertThat(call("control","request",body,CONTROL,"cross-site",true).getResponse().getStatus()).isEqualTo(403);
        assertThat(call("control","request",body,CONTROL,"same-origin",false).getResponse().getStatus()).isEqualTo(403);
        verifyNoInteractions(sender);
        assertThat(count("SELECT count(*) FROM otp_codes")).isZero();
    }

    @Test void changedCredentialGrantEmailAndMustChangeCannotConsume()throws Exception{
        UUID challenge=issue("control",ADMIN_EMAIL,PASSWORD);String otp=code(challenge);
        String changed=UUID.randomUUID().toString()+"Aa1!";
        jdbc.update("UPDATE users SET password_hash=? WHERE id=?",passwords.encode(changed),ADMIN);
        assertThat(login("control",ADMIN_EMAIL,changed,challenge,otp).getResponse().getStatus()).isEqualTo(401);
        UUID guard=issue("partner",GUARD_EMAIL,PASSWORD);String guardCode=code(guard);
        jdbc.update("INSERT INTO user_roles(user_id,lot_id,role) VALUES(?,?,'MANAGER')",GUARD,lot);
        assertThat(login("partner",GUARD_EMAIL,PASSWORD,guard,guardCode).getResponse().getStatus()).isEqualTo(401);
        UUID owner=issue("partner",OWNER_EMAIL,PASSWORD);String ownerCode=code(owner);
        jdbc.update("UPDATE users SET must_change_password=TRUE WHERE id=?",OWNER);
        assertThat(login("partner",OWNER_EMAIL,PASSWORD,owner,ownerCode).getResponse().getStatus()).isEqualTo(401);
        jdbc.update("UPDATE users SET email='changed@example.invalid' WHERE id=?",GUARD);
        assertThat(login("partner",GUARD_EMAIL,PASSWORD,guard,guardCode).getResponse().getStatus()).isEqualTo(401);
        var legacy=legacy("partner","SP-STAGE-2",PASSWORD,null);
        assertThat(json(legacy).get("code").asText()).isEqualTo("TWO_FA_REQUIRED");
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
    }

    @Test void wrongOtpAttemptsLockAccountAndNoReplayOrCrossPurpose()throws Exception{
        UUID challenge=issue("control",ADMIN_EMAIL,PASSWORD);String valid=code(challenge);
        assertThat(login("partner",ADMIN_EMAIL,PASSWORD,challenge,valid).getResponse().getStatus()).isEqualTo(401);
        // Existing GO passwordless login cannot consume the stage Control OTP.
        var go=mvc.perform(post("/api/v1/auth/go/email-otp/login").header("X-SmartPark-Staging-Key",STAGE_KEY)
                .header("Origin","https://go.example.com").header("Sec-Fetch-Site","same-origin").contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("email",ADMIN_EMAIL,"challengeId",challenge,"code",valid)))).andReturn();
        assertThat(go.getResponse().getStatus()).isEqualTo(401);
        for(int n=0;n<5;n++)assertThat(login("control",ADMIN_EMAIL,PASSWORD,challenge,wrong(valid)).getResponse().getStatus()).isEqualTo(401);
        assertThat(count("SELECT attempts FROM otp_codes WHERE id=?",challenge)).isEqualTo(5);
        assertThat(count("SELECT failed_login_count FROM users WHERE id=?",ADMIN)).isEqualTo(5);
        assertThat(count("SELECT count(*) FROM users WHERE id=? AND locked_until>?",ADMIN,java.sql.Timestamp.from(clock.instant()))).isEqualTo(1);
        assertThat(login("control",ADMIN_EMAIL,PASSWORD,challenge,valid).getResponse().getStatus()).isEqualTo(401);
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
    }

    @Test void resendCooldownExpiryAndConcurrentCorrectConsumeOneSession()throws Exception{
        UUID first=issue("partner",OWNER_EMAIL,PASSWORD);String firstCode=code(first);
        UUID throttled=issue("partner",OWNER_EMAIL,PASSWORD);
        assertThat(throttled).isNotEqualTo(first);
        // Wait until the bounded async issue would have attempted reservation (no second send).
        Thread.sleep(200);
        assertThat(codes).hasSize(1);assertThat(count("SELECT count(*) FROM otp_codes WHERE user_id=?",OWNER)).isEqualTo(1);
        clock.advance(61);
        UUID second=issue("partner",OWNER_EMAIL,PASSWORD);String secondCode=code(second);
        assertThat(login("partner",OWNER_EMAIL,PASSWORD,first,firstCode).getResponse().getStatus()).isEqualTo(401);
        clock.advance(301);
        assertThat(login("partner",OWNER_EMAIL,PASSWORD,second,secondCode).getResponse().getStatus()).isEqualTo(401);
        UUID third=issue("partner",OWNER_EMAIL,PASSWORD);String thirdCode=code(third);
        var pool=Executors.newFixedThreadPool(2);var gate=new CyclicBarrier(2);
        try{
            Callable<Integer> task=()->{gate.await(5,TimeUnit.SECONDS);return login("partner",OWNER_EMAIL,PASSWORD,third,thirdCode).getResponse().getStatus();};
            var a=pool.submit(task);var b=pool.submit(task);
            assertThat(List.of(a.get(20,TimeUnit.SECONDS),b.get(20,TimeUnit.SECONDS))).containsExactlyInAnyOrder(200,401);
        }finally{pool.shutdownNow();}
        assertThat(count("SELECT count(*) FROM auth_sessions WHERE user_id=? AND portal='PARTNER'",OWNER)).isEqualTo(1);
    }

    @Test void providerFailureNeverActivatesChallengeOrIssuesSession()throws Exception{
        doAnswer(a->{codes.put(a.getArgument(0),a.getArgument(2));return false;}).when(sender).send(any(),anyString(),anyString());
        UUID challenge=issue("control",ADMIN_EMAIL,PASSWORD);
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
        while(!codes.containsKey(challenge)&&System.nanoTime()<until)Thread.sleep(25);
        assertThat(codes).containsKey(challenge);
        assertThat(count("SELECT count(*) FROM otp_codes WHERE id=? AND used_at IS NOT NULL",challenge)).isEqualTo(1);
        assertThat(login("control",ADMIN_EMAIL,PASSWORD,challenge,codes.get(challenge)).getResponse().getStatus()).isEqualTo(401);
        assertThat(count("SELECT count(*) FROM auth_sessions")).isZero();
    }
    @Test void caseCollisionAndMustChangeAtRequestNeverSend()throws Exception{
        jdbc.update("""
            INSERT INTO users(email,phone,smart_id,full_name,password_hash)
            VALUES(?,?,'SP-COLLIDE','Synthetic collision',?)
            """,ADMIN_EMAIL.toUpperCase(Locale.ROOT),syntheticPhone(99),passwords.encode(PASSWORD));
        issue("control",ADMIN_EMAIL,PASSWORD);
        jdbc.update("UPDATE users SET must_change_password=true WHERE id=?",GUARD);
        issue("partner",GUARD_EMAIL,PASSWORD);
        verifyNoInteractions(sender);
        assertThat(count("SELECT count(*) FROM otp_codes")).isZero();
    }
    private MvcResult changeOwn(String token,String current,String next)throws Exception {
        return mvc.perform(post("/api/v1/super-admin/account/change-password")
                .header("X-SmartPark-Staging-Key", STAGE_KEY).header("Authorization","Bearer "+token)
                .header("Origin",CONTROL).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("currentPassword",current,"newPassword",next)))).andReturn();
    }

    @Test void controlOwnPasswordRequiresCurrentSessionAndCredentialAndEnablesOtpAfterRealChange()throws Exception {
        UUID first=issue("control",ADMIN_EMAIL,PASSWORD);
        String token1=json(login("control",ADMIN_EMAIL,PASSWORD,first,code(first))).get("accessToken").asText();
        clock.advance(120);
        UUID second=issue("control",ADMIN_EMAIL,PASSWORD);
        String token2=json(login("control",ADMIN_EMAIL,PASSWORD,second,code(second))).get("accessToken").asText();
        String driver=json(legacy("go","driver@example.invalid",PASSWORD,null)).get("accessToken").asText();
        jdbc.update("UPDATE users SET must_change_password=TRUE WHERE id=?",ADMIN);
        String next=UUID.randomUUID().toString()+"Aa1!";
        assertThat(changeOwn(driver,PASSWORD,next).getResponse().getStatus()).isEqualTo(403);
        assertThat(changeOwn(token1,UUID.randomUUID().toString(),next).getResponse().getStatus()).isEqualTo(401);
        assertThat(changeOwn(token1,PASSWORD,PASSWORD).getResponse().getStatus()).isEqualTo(422);
        assertThat(count("SELECT count(*) FROM users WHERE id=? AND must_change_password",ADMIN)).isEqualTo(1);
        clock.advance(120);
        UUID denied=issue("control",ADMIN_EMAIL,PASSWORD);
        assertThat(login("control",ADMIN_EMAIL,PASSWORD,denied,String.format(Locale.ROOT,"%06d",0)).getResponse().getStatus()).isEqualTo(401);
        var changed=changeOwn(token1,PASSWORD,next);
        assertThat(changed.getResponse().getStatus()).isEqualTo(200);
        assertThat(json(changed).get("status").asText()).isEqualTo("PASSWORD_UPDATED");
        assertThat(count("SELECT count(*) FROM users WHERE id=? AND NOT must_change_password AND two_fa_secret_hash=?",ADMIN,encryptedTotp)).isEqualTo(1);
        assertThat(count("SELECT count(*) FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL",ADMIN)).isEqualTo(1);
        assertThat(changeOwn(token2,next,UUID.randomUUID().toString()+"Aa1!").getResponse().getStatus()).isEqualTo(401);
        assertThat(count("SELECT count(*) FROM audit_logs WHERE actor_id=? AND action='CONTROL_PASSWORD_CHANGED'",ADMIN)).isEqualTo(1);
        assertThat(passwords.matches(next,jdbc.queryForObject("SELECT password_hash FROM users WHERE id=?",String.class,ADMIN))).isTrue();
        clock.advance(120);
        UUID fresh=issue("control",ADMIN_EMAIL,next);
        var relogin=login("control",ADMIN_EMAIL,next,fresh,code(fresh));
        assertThat(relogin.getResponse().getStatus()).isEqualTo(200);
        assertThat(json(relogin).get("roles").get(0).get("role").asText()).isEqualTo("SYS_ADMIN");
    }
}
