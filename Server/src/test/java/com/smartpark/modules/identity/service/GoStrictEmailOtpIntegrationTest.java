package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TokenHasher;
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

import java.sql.Timestamp;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

/** All accounts, passwords, tokens and mail delivery are synthetic and local. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class GoStrictEmailOtpIntegrationTest {
    static EmbeddedPostgres pg;
    static final String GO="http://localhost:3003",PARTNER="http://localhost:3002";
    static final String BASE="/api/v1/auth/go/email-otp/",PASSWORD="SyntheticPass9",NEW="NewSyntheticPass9";
    static final AtomicInteger PHONES=new AtomicInteger(100);
    @BeforeAll static void start()throws Exception{pg=EmbeddedPostgres.builder().start();}
    @AfterAll static void stop()throws Exception{if(pg!=null)pg.close();}
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r){
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");r.add("spring.datasource.password",()->"postgres");
        r.add("SMARTPARK_EMAIL_OTP_ENABLED",()->"true");r.add("SMARTPARK_GO_EMAIL_REGISTRATION_ENABLED",()->"true");
        r.add("SMARTPARK_EMAIL_OTP_HASH_KEY",()->"a".repeat(64));
        r.add("SMARTPARK_GO_EMAIL_OTP_LOGIN_REQUIRED",()->"true");
        r.add("SMARTPARK_GO_OTP_ALLOWED_ORIGINS",()->GO);
        r.add("SMARTPARK_CORS_ALLOWED_ORIGINS",()->GO+","+PARTNER+",http://localhost:3001");
    }
    static final class MutableClock extends Clock {
        final AtomicReference<Instant> now=new AtomicReference<>(Instant.now());
        void advance(long seconds){now.updateAndGet(t->t.plusSeconds(seconds));}
        public ZoneId getZone(){return ZoneOffset.UTC;}public Clock withZone(ZoneId zone){return this;}public Instant instant(){return now.get();}
    }
    @TestConfiguration static class TimeConfig {@Bean @Primary MutableClock strictClock(){return new MutableClock();}}
    @Autowired MutableClock clock;@Autowired MockMvc mvc;@Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate jdbc;@Autowired PasswordEncoder passwords;@Autowired EmailOtpService otp;@Autowired JwtService jwt;
    @MockitoBean EmailOtpSender sender;
    final Map<UUID,String> codes=new ConcurrentHashMap<>();final AtomicInteger peers=new AtomicInteger();
    record Driver(UUID id,String email,String phone,String smartId){}
    Driver driver;
    @BeforeEach void setup(){
        clock.advance(120);when(sender.send(any(),anyString(),anyString())).thenAnswer(a->{codes.put(a.getArgument(0),a.getArgument(2));return true;});
        driver=user(UUID.randomUUID()+"@example.com",true,"DRIVER");
    }
    Driver user(String email,boolean verified,String role){UUID id=UUID.randomUUID();String phone=String.format(Locale.ROOT,"090%07d",PHONES.incrementAndGet()),smart="SP-"+id.toString().substring(0,8);
        jdbc.update("INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,status) VALUES(?,?,?,?,?,?,'ACTIVE')",id,email,phone,smart,"Synthetic OTP",passwords.encode(PASSWORD));
        jdbc.update("INSERT INTO user_roles(user_id,role,status) VALUES(?,?,'ACTIVE')",id,role);
        jdbc.update("INSERT INTO wallets(user_id) VALUES(?)",id);
        if(verified){Instant at=clock.instant().minusSeconds(120);jdbc.update("INSERT INTO otp_codes(id,created_at,user_id,destination,purpose,code_hash,expires_at,used_at) VALUES(?,?,?,?, 'EMAIL_VERIFIED',?,?,?)",
                UUID.randomUUID(),stamp(at),id,email,"0".repeat(64),stamp(at.plusSeconds(300)),stamp(at.plusSeconds(1)));}
        return new Driver(id,email,phone,smart);
    }
    static Timestamp stamp(Instant t){return Timestamp.from(t);}
    MvcResult call(String path,Map<String,?> body)throws Exception{return callAt(path,body,GO,"same-origin");}
    MvcResult callAt(String path,Map<String,?> body,String origin,String site)throws Exception{
        var req=post(path).contentType("application/json").content(mapper.writeValueAsString(body)).with(r->{r.setRemoteAddr("192.0.2."+((peers.incrementAndGet()%240)+1));return r;});
        if(origin!=null)req.header("Origin",origin);if(site!=null)req.header("Sec-Fetch-Site",site);return mvc.perform(req).andReturn();
    }
    JsonNode json(MvcResult r)throws Exception{return mapper.readTree(r.getResponse().getContentAsString());}
    UUID challenge(MvcResult r)throws Exception{
        assertThat(r.getResponse().getStatus()).isEqualTo(202);noToken(r);
        assertThat(r.getResponse().getHeader("Cache-Control")).contains("no-store");
        var value=json(r);assertThat(value.size()).isEqualTo(4);
        assertThat(value.path("status").asText()).isEqualTo("ACCEPTED");
        assertThat(value.path("expiresInSeconds").asInt()).isEqualTo(300);
        assertThat(value.path("retryAfterSeconds").asInt()).isEqualTo(60);
        return UUID.fromString(value.path("challengeId").asText());
    }
    String awaitCode(UUID id)throws Exception{
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(10);
        while(System.nanoTime()<until){if(codes.containsKey(id)&&Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM otp_codes WHERE id=? AND used_at IS NULL)",Boolean.class,id)))return codes.get(id);Thread.sleep(25);}
        throw new AssertionError("Mock-only challenge did not activate");
    }
    int sessions(UUID user){return jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=?",Integer.class,user);}
    void noToken(MvcResult r)throws Exception{assertThat(r.getResponse().getHeader("Set-Cookie")).isNull();assertThat(json(r).has("accessToken")).isFalse();}
    record Legacy(String token,String refresh,UUID id,UUID family){}
    Legacy oldSession(){UUID id=UUID.randomUUID(),family=UUID.randomUUID();String raw=TokenHasher.generateOpaqueToken();Instant at=clock.instant();
        jdbc.update("INSERT INTO auth_sessions(id,created_at,user_id,family_id,portal,refresh_token_hash,device_label,expires_at) VALUES(?,?,?,?,'GO',?,'Synthetic legacy',?)",id,stamp(at),driver.id(),family,TokenHasher.sha256Hex(raw),stamp(at.plusSeconds(3600)));
        var p=new SmartParkPrincipal(driver.id(),driver.smartId(),PortalType.GO,id,List.of(new SmartParkPrincipal.RoleGrant(RoleName.DRIVER,null)));
        return new Legacy(jwt.issueAccessToken(p),raw,id,family);
    }
    @Test void oldPasswordLoginEmaiIPhoneSmartIdDeniedWhenStrictConfigured()throws Exception{
        List<Integer> statuses=new ArrayList<>();for(String identifier:List.of(driver.email(),driver.phone(),driver.smartId())){
            var r=call("/api/v1/auth/login",Map.of("identifier",identifier,"password",PASSWORD,"portal","GO"));statuses.add(r.getResponse().getStatus());}
        assertThat(statuses).containsExactly(401,401,401);assertThat(sessions(driver.id())).isZero();
    }
    @Test void oldPasswordlessRequestDeniedWhenStrictConfigured()throws Exception{
        var r=call(BASE+"request",Map.of("email",driver.email(),"purpose","LOGIN"));assertThat(r.getResponse().getStatus()).isEqualTo(401);noToken(r);assertThat(sessions(driver.id())).isZero();
    }
    @Test void oldPasswordlessCodeCannotMintSessionWhenStrictConfigured()throws Exception{
        var issue=otp.issue(driver.email(),EmailOtpService.Purpose.LOGIN,driver.id());assertThat(issue.status()).isEqualTo(EmailOtpService.IssueStatus.ACCEPTED);String code=awaitCode(issue.challengeId());
        var r=call(BASE+"login",Map.of("challengeId",issue.challengeId(),"email",driver.email(),"code",code));assertThat(r.getResponse().getStatus()).isEqualTo(401);noToken(r);assertThat(sessions(driver.id())).isZero();
    }
    @Test void legacyAccessDeniedWhenStrictConfigured()throws Exception{
        var old=oldSession();var r=mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+old.token())).andReturn();assertThat(r.getResponse().getStatus()).isEqualTo(401);
    }
    @Test void legacyRefreshDeniedWhenStrictConfigured()throws Exception{
        var old=oldSession();var r=call("/api/v1/auth/refresh",Map.of("refreshToken",old.refresh()));assertThat(r.getResponse().getStatus()).isEqualTo(401);noToken(r);assertThat(sessions(driver.id())).isOne();
    }

    UUID issueStrict(Driver d,String password)throws Exception{
        return challenge(call(BASE+"password/request",Map.of("email",d.email(),"password",password)));
    }
    MvcResult verify(Driver d,String password,UUID id,String code)throws Exception{
        return call(BASE+"password/login",Map.of("email",d.email(),"password",password,"challengeId",id,"code",code));
    }
    void denied(MvcResult r)throws Exception{assertThat(r.getResponse().getStatus()).isEqualTo(401);noToken(r);}
    @Test void passwordThenEmailIssuesSingleStrictSessionAndRotatesFactor()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        assertThat(code).matches("[0-9]{6}");assertThat(sessions(driver.id())).isZero();
        var result=verify(driver,PASSWORD,id,code);assertThat(result.getResponse().getStatus()).isEqualTo(200);
        assertThat(result.getResponse().getHeader("Cache-Control")).contains("no-store");
        assertThat(jdbc.queryForObject("SELECT go_password_email_verified FROM auth_sessions WHERE user_id=?",Boolean.class,driver.id())).isTrue();
        var token=json(result).path("accessToken").asText();
        assertThat(mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+token)).andReturn().getResponse().getStatus()).isEqualTo(200);
        String cookie=result.getResponse().getHeader("Set-Cookie");assertThat(cookie).isNotNull();
        String raw=cookie.substring(cookie.indexOf('=')+1,cookie.indexOf(';'));
        var rotation=call("/api/v1/auth/refresh",Map.of("refreshToken",raw));
        assertThat(rotation.getResponse().getStatus()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=? AND go_password_email_verified",Integer.class,driver.id())).isEqualTo(2);
        denied(verify(driver,PASSWORD,id,code));assertThat(sessions(driver.id())).isEqualTo(2);
    }
    @Test void exactOriginOnlyEvenSiblingCorsAllowed()throws Exception{
        var body=Map.of("email",driver.email(),"password",PASSWORD);
        for(String origin:List.of(PARTNER,"http://localhost:3001","http://localhost:3003/","https://example.com")){
            assertThat(callAt(BASE+"password/request",body,origin,"same-origin").getResponse().getStatus()).isEqualTo(403);
        }
        assertThat(callAt(BASE+"password/request",body,null,null).getResponse().getStatus()).isEqualTo(403);
        assertThat(callAt(BASE+"password/request",body,GO,"same-site").getResponse().getStatus()).isEqualTo(403);
    }
    @Test void genericAcceptanceForUnknownWrongUnverifiedLockedAndDemo()throws Exception{
        Driver unverified=user(UUID.randomUUID()+"@example.com",false,"DRIVER");
        Driver locked=user(UUID.randomUUID()+"@example.com",true,"DRIVER");
        jdbc.update("UPDATE users SET locked_until=? WHERE id=?",stamp(clock.instant().plusSeconds(900)),locked.id());
        Driver demo=user(UUID.randomUUID()+"@example.invalid",true,"DRIVER");
        var ids=List.of(issueStrict(driver,"WrongPass9"),issueStrict(unverified,PASSWORD),issueStrict(locked,PASSWORD),
                issueStrict(demo,PASSWORD),challenge(call(BASE+"password/request",Map.of("email",UUID.randomUUID()+"@example.com","password",PASSWORD))));
        Thread.sleep(300);for(UUID id:ids){assertThat(codes).doesNotContainKey(id);assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE id=?",Integer.class,id)).isZero();}
        assertThat(sessions(driver.id())).isZero();
    }
    @Test void wrongPasswordAndOldPurposeCannotConsumeStrictCode()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        denied(verify(driver,"WrongPass9",id,code));
        assertThat(jdbc.queryForObject("SELECT attempts FROM otp_codes WHERE id=?",Integer.class,id)).isZero();
        denied(call(BASE+"login",Map.of("email",driver.email(),"challengeId",id,"code",code)));
        assertThat(verify(driver,PASSWORD,id,code).getResponse().getStatus()).isEqualTo(200);
    }
    @Test void passwordChangeAndGrantRevocationInvalidateChallenge()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        jdbc.update("UPDATE users SET password_hash=? WHERE id=?",passwords.encode(NEW),driver.id());
        denied(verify(driver,NEW,id,code));assertThat(sessions(driver.id())).isZero();
        clock.advance(61);
        UUID second=issueStrict(driver,NEW);String secondCode=awaitCode(second);
        jdbc.update("DELETE FROM user_roles WHERE user_id=?",driver.id());
        denied(verify(driver,NEW,second,secondCode));assertThat(sessions(driver.id())).isZero();
    }
    @Test void wrongOtpAttemptsLockAccountAndConsumeChallenge()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        String wrong=code.equals("000000")?"000001":"000000";
        for(int n=0;n<5;n++) denied(verify(driver,PASSWORD,id,wrong));
        assertThat(jdbc.queryForObject("SELECT attempts FROM otp_codes WHERE id=?",Integer.class,id)).isEqualTo(5);
        assertThat(jdbc.queryForObject("SELECT locked_until IS NOT NULL FROM users WHERE id=?",Boolean.class,driver.id())).isTrue();
        denied(verify(driver,PASSWORD,id,code));assertThat(sessions(driver.id())).isZero();
    }
    @Test void cooldownResendAndExpiry()throws Exception{
        UUID first=issueStrict(driver,PASSWORD);String old=awaitCode(first);
        UUID suppressed=issueStrict(driver,PASSWORD);Thread.sleep(300);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE id=?",Integer.class,suppressed)).isZero();
        clock.advance(61);
        UUID second=issueStrict(driver,PASSWORD);String code=awaitCode(second);
        denied(verify(driver,PASSWORD,first,old));clock.advance(300);
        denied(verify(driver,PASSWORD,second,code));assertThat(sessions(driver.id())).isZero();
    }
    @Test void strictFactorCannotBeUpgradedInPlace(){
        var old=oldSession();
        assertThatThrownBy(()->jdbc.update("UPDATE auth_sessions SET go_password_email_verified=true WHERE id=?",old.id()))
                .isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }
    @Test void concurrentCodeReplayMintsExactlyOneSession()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        try(var pool=Executors.newFixedThreadPool(2)){
            var futures=pool.invokeAll(List.<Callable<Integer>>of(
                    ()->verify(driver,PASSWORD,id,code).getResponse().getStatus(),
                    ()->verify(driver,PASSWORD,id,code).getResponse().getStatus()));
            assertThat(List.of(futures.get(0).get(),futures.get(1).get())).containsExactlyInAnyOrder(200,401);
        }
        assertThat(sessions(driver.id())).isOne();
    }

    @Test void roleRevocationAfterVerifiedSessionDeniesAccessAndRefresh()throws Exception{
        UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        var result=verify(driver,PASSWORD,id,code);assertThat(result.getResponse().getStatus()).isEqualTo(200);
        String token=json(result).path("accessToken").asText();
        String cookie=result.getResponse().getHeader("Set-Cookie");
        String raw=cookie.substring(cookie.indexOf('=')+1,cookie.indexOf(';'));
        jdbc.update("DELETE FROM user_roles WHERE user_id=?",driver.id());
        assertThat(mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+token)).andReturn().getResponse().getStatus()).isEqualTo(401);
        denied(call("/api/v1/auth/refresh",Map.of("refreshToken",raw)));
        assertThat(sessions(driver.id())).isOne();
    }

    @Test void actualPasswordResetPreservesRecoveryAndRevokesStrictSessionsAndChallenges()throws Exception{
        UUID first=issueStrict(driver,PASSWORD);String firstCode=awaitCode(first);
        var logged=verify(driver,PASSWORD,first,firstCode);assertThat(logged.getResponse().getStatus()).isEqualTo(200);
        String token=json(logged).path("accessToken").asText();
        clock.advance(61);
        UUID pending=issueStrict(driver,PASSWORD);String pendingCode=awaitCode(pending);
        clock.advance(61);
        UUID reset=challenge(call(BASE+"request",Map.of("email",driver.email(),"purpose","PASSWORD_RESET")));
        String resetCode=awaitCode(reset);
        var outcome=call(BASE+"reset-password",Map.of("email",driver.email(),"challengeId",reset,"code",resetCode,"newPassword",NEW));
        assertThat(outcome.getResponse().getStatus()).isEqualTo(200);
        denied(verify(driver,NEW,pending,pendingCode));
        assertThat(mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+token)).andReturn().getResponse().getStatus()).isEqualTo(401);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL",Integer.class,driver.id())).isZero();
        clock.advance(61);
        UUID next=issueStrict(driver,NEW);assertThat(verify(driver,NEW,next,awaitCode(next)).getResponse().getStatus()).isEqualTo(200);
    }
    @Test void retiredPasswordEndpointDoesNotRevealCredentialValidity()throws Exception{
        var valid=call("/api/v1/auth/login",Map.of("identifier",driver.email(),"password",PASSWORD,"portal","GO"));
        var wrong=call("/api/v1/auth/login",Map.of("identifier",driver.email(),"password","WrongPass9","portal","GO"));
        var absent=call("/api/v1/auth/login",Map.of("identifier",UUID.randomUUID()+"@example.com","password",PASSWORD,"portal","GO"));
        for(var response:List.of(valid,wrong,absent)) denied(response);
        assertThat(json(valid).path("code")).isEqualTo(json(wrong).path("code")).isEqualTo(json(absent).path("code"));
        assertThat(jdbc.queryForObject("SELECT failed_login_count FROM users WHERE id=?",Integer.class,driver.id())).isZero();
    }

    private Instant atFraction(int nanos){
        Instant at=clock.instant().plusSeconds(120).truncatedTo(java.time.temporal.ChronoUnit.SECONDS).plusNanos(nanos);
        clock.now.set(at);return at;
    }
    private Instant expiry(Instant issued){
        return issued.truncatedTo(java.time.temporal.ChronoUnit.MICROS).plusSeconds(300);
    }
    @Test void deterministicSubMicrosecondExpiryNeverMintsSessionAtTtl()throws Exception{
        var statuses=new ArrayList<Integer>();
        for(int fraction:new int[]{1,499,500,999}){
            Driver d=user(UUID.randomUUID()+"@example.com",true,"DRIVER");
            Instant issued=atFraction(fraction);
            UUID id=issueStrict(d,PASSWORD);String code=awaitCode(id);
            clock.now.set(issued.plusSeconds(300));
            statuses.add(verify(d,PASSWORD,id,code).getResponse().getStatus());
        }
        assertThat(statuses).containsExactly(401,401,401,401);
    }
    @Test void storedExpiryFloorsAndLastMicrosecondIsUsableButBoundaryIsNot()throws Exception{
        Driver before=user(UUID.randomUUID()+"@example.com",true,"DRIVER");
        Instant issued=atFraction(999);UUID id=issueStrict(before,PASSWORD);String code=awaitCode(id);
        assertThat(jdbc.queryForObject("SELECT expires_at FROM otp_codes WHERE id=?",Timestamp.class,id).toInstant()).isEqualTo(expiry(issued));
        clock.now.set(expiry(issued).minusNanos(1000));assertThat(verify(before,PASSWORD,id,code).getResponse().getStatus()).isEqualTo(200);
        Driver boundary=user(UUID.randomUUID()+"@example.com",true,"DRIVER");
        Instant second=atFraction(500);UUID next=issueStrict(boundary,PASSWORD);String nextCode=awaitCode(next);
        clock.now.set(expiry(second));denied(verify(boundary,PASSWORD,next,nextCode));assertThat(sessions(boundary.id())).isZero();
    }
    @Test void preciseExpiryAppliesToAllEmailPurposes()throws Exception{
        var results=new ArrayList<EmailOtpService.Verification>();
        for(var purpose:EmailOtpService.Purpose.values()){
            Driver d=user(UUID.randomUUID()+"@example.com",false,"DRIVER");
            UUID subject=purpose==EmailOtpService.Purpose.REGISTRATION?null:d.id();
            Instant issued=atFraction(999);
            var issue=otp.issue(d.email(),purpose,subject);
            assertThat(issue.status()).isEqualTo(EmailOtpService.IssueStatus.ACCEPTED);
            String code=awaitCode(issue.challengeId());
            clock.now.set(issued.plusSeconds(300));
            results.add(otp.consume(issue.challengeId(),d.email(),purpose,subject,code));
        }
        assertThat(results).containsOnly(EmailOtpService.Verification.INVALID);
    }
    @Test void preciseCooldownKeepsOldUntilBoundaryAndRetiresOnNewIssue()throws Exception{
        Driver d=user(UUID.randomUUID()+"@example.com",false,"DRIVER");
        Instant issued=atFraction(999);
        var first=otp.issue(d.email(),EmailOtpService.Purpose.LOGIN,d.id());
        assertThat(first.status()).isEqualTo(EmailOtpService.IssueStatus.ACCEPTED);
        String firstCode=awaitCode(first.challengeId());
        Instant boundary=issued.truncatedTo(java.time.temporal.ChronoUnit.MICROS).plusSeconds(60);
        clock.now.set(boundary.minusNanos(1000));
        assertThat(otp.issue(d.email(),EmailOtpService.Purpose.LOGIN,d.id()).status()).isEqualTo(EmailOtpService.IssueStatus.RATE_LIMITED);
        clock.now.set(boundary);
        var second=otp.issue(d.email(),EmailOtpService.Purpose.LOGIN,d.id());
        assertThat(second.status()).isEqualTo(EmailOtpService.IssueStatus.ACCEPTED);
        assertThat(otp.consume(first.challengeId(),d.email(),EmailOtpService.Purpose.LOGIN,d.id(),firstCode)).isEqualTo(EmailOtpService.Verification.INVALID);
        assertThat(otp.consume(second.challengeId(),d.email(),EmailOtpService.Purpose.LOGIN,d.id(),awaitCode(second.challengeId()))).isEqualTo(EmailOtpService.Verification.VERIFIED);
    }
    @Test void deliveryCompletingAtExactTtlCannotActivateCode()throws Exception{
        Driver d=user(UUID.randomUUID()+"@example.com",false,"DRIVER");
        Instant issued=atFraction(999);
        doAnswer(a->{
            codes.put(a.getArgument(0),a.getArgument(2));clock.now.set(issued.plusSeconds(300));return true;
        }).when(sender).send(any(),anyString(),anyString());
        UUID id=UUID.randomUUID();
        assertThat(otp.issue(id,d.email(),EmailOtpService.Purpose.LOGIN,d.id()).status()).isEqualTo(EmailOtpService.IssueStatus.UNAVAILABLE);
        assertThat(otp.consume(id,d.email(),EmailOtpService.Purpose.LOGIN,d.id(),codes.get(id))).isEqualTo(EmailOtpService.Verification.INVALID);
    }

    @Test void strictAccountLockStillDeniesUntilStoredDeadline()throws Exception{
        atFraction(999);UUID id=issueStrict(driver,PASSWORD);String code=awaitCode(id);
        String wrong=code.equals("000000")?"000001":"000000";
        for(int n=0;n<5;n++) denied(verify(driver,PASSWORD,id,wrong));
        Instant locked=jdbc.queryForObject("SELECT locked_until FROM users WHERE id=?",Timestamp.class,driver.id()).toInstant();
        clock.now.set(locked.minusNanos(1000));
        UUID deniedId=issueStrict(driver,PASSWORD);Thread.sleep(250);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE id=?",Integer.class,deniedId)).isZero();
        assertThat(sessions(driver.id())).isZero();
        clock.now.set(locked);
        UUID next=issueStrict(driver,PASSWORD);assertThat(verify(driver,PASSWORD,next,awaitCode(next)).getResponse().getStatus()).isEqualTo(200);
    }
}
