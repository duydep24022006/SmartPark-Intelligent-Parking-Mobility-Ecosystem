package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class GoEmailOtpIntegrationTest {
    static EmbeddedPostgres pg;
    @BeforeAll static void start() throws Exception { pg=EmbeddedPostgres.builder().start(); }
    @AfterAll static void stop() throws Exception { if(pg!=null) pg.close(); }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",()->pg.getJdbcUrl("postgres","postgres"));
        r.add("spring.datasource.username",()->"postgres");
        r.add("spring.datasource.password",()->"postgres");
        r.add("SMARTPARK_EMAIL_OTP_ENABLED",()->"true");
        r.add("SMARTPARK_GO_EMAIL_REGISTRATION_ENABLED",()->"true");
        r.add("SMARTPARK_EMAIL_OTP_HASH_KEY",()->"a".repeat(64)); // synthetic only
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PasswordEncoder passwords;
    @Autowired EmailOtpService otp;
    @Autowired PlatformTransactionManager manager;
    @Autowired Clock clock;
    @MockitoBean EmailOtpSender sender;
    final Map<UUID,String> codes=new ConcurrentHashMap<>();
    final AtomicInteger peers=new AtomicInteger();
    static final String BASE="/api/v1/auth/go/email-otp/";
    static final String OLD="SyntheticPass9";
    static final String NEW="NewSyntheticPass9";

    @BeforeEach void sender() {
        when(sender.send(any(),anyString(),anyString())).thenAnswer(a->{codes.put(a.getArgument(0),a.getArgument(2));return true;});
    }

    MvcResult call(String path,Map<String,?> body,String bearer) throws Exception {
        var request=post(path).contentType("application/json").content(mapper.writeValueAsString(body))
                .header("Origin","http://localhost:3003").header("Sec-Fetch-Site","same-origin")
                .with(r->{r.setRemoteAddr("192.0.2."+((peers.incrementAndGet()%240)+1));return r;});
        if(bearer!=null) request.header("Authorization","Bearer "+bearer);
        return mvc.perform(request).andReturn();
    }
    JsonNode json(MvcResult r){try{return mapper.readTree(r.getResponse().getContentAsString());}catch(Exception e){throw new AssertionError(e);}}
    UUID challenge(MvcResult r){assertThat(r.getResponse().getStatus()).isEqualTo(202);return UUID.fromString(json(r).path("challengeId").asText());}
    String awaitCode(UUID id) throws Exception {
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(12);
        while(System.nanoTime()<until){
            String code=codes.get(id);
            if(code!=null && Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM otp_codes WHERE id=? AND used_at IS NULL)",Boolean.class,id)))return code;
            Thread.sleep(25);
        }
        throw new AssertionError("mock OTP challenge did not activate");
    }
    void cooldown(String email){jdbc.update("UPDATE otp_codes SET created_at=created_at-interval '61 seconds' WHERE destination=?",email);}
    UUID user(String email,String phone,String role) {
        UUID id=UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,status) VALUES(?,?,?,?,?,?,'ACTIVE')",
                id,email,phone,"SP-"+id.toString().substring(0,8),"Synthetic User",passwords.encode(OLD));
        jdbc.update("INSERT INTO user_roles(user_id,role,status) VALUES(?,?,'ACTIVE')",id,role);
        jdbc.update("INSERT INTO wallets(user_id) VALUES(?)",id);
        return id;
    }
    String passwordLogin(String email,String password) throws Exception {
        var r=call("/api/v1/auth/login",Map.of("identifier",email,"password",password,"portal","GO"),null);
        assertThat(r.getResponse().getStatus()).isEqualTo(200);return json(r).path("accessToken").asText();
    }

    @Test void registrationPolicyAndGoOnlyLoginResetReplay() throws Exception {
        // Real policy must exist; no implicit agreement or auto-created policy.
        mvc.perform(get(BASE+"registration-policy")).andExpect(status().isServiceUnavailable());
        UUID admin=user("policy-admin@example.invalid","0900000001","SYS_ADMIN");
        UUID policy=UUID.randomUUID();
        jdbc.update("INSERT INTO system_settings(id,key,version,value,changed_by) VALUES(?,'GO_REGISTRATION_PRIVACY_POLICY',7,?::jsonb,?)",
                policy,"{\"title\":\"Synthetic policy\",\"text\":\"Synthetic test notice only\"}",admin);
        mvc.perform(get(BASE+"registration-policy")).andExpect(status().isOk()).andExpect(jsonPath("$.version").value(7));
        String email="registered@example.invalid";
        var missing=call(BASE+"request",Map.of("email",email,"purpose","REGISTRATION"),null);
        assertThat(missing.getResponse().getStatus()).isEqualTo(422);
        UUID id=challenge(call(BASE+"request",Map.of("email",email,"purpose","REGISTRATION","consentAccepted",true,"consentPolicyId",policy,"consentVersion",7),null));
        String code=awaitCode(id);
        assertThat(jdbc.queryForObject("SELECT code_hash FROM otp_codes WHERE id=?",String.class,id)).hasSize(64).isNotEqualTo(code);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email=?",Integer.class,email)).isZero();
        var registration=Map.of("challengeId",id,"email",email,"code",code,"fullName","Synthetic Driver",
                "password",OLD,"consentAccepted",true,"consentPolicyId",policy,"consentVersion",7);
        var unverifiedPhone=new HashMap<String,Object>(registration);
        unverifiedPhone.put("phone","0900000002");
        assertThat(call(BASE+"register",unverifiedPhone,null).getResponse().getStatus()).isEqualTo(422);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE phone='0900000002'",Integer.class)).isZero();
        var registered=call(BASE+"register",registration,null);assertThat(registered.getResponse().getStatus()).isEqualTo(201);
        UUID u=jdbc.queryForObject("SELECT id FROM users WHERE email=?",UUID.class,email);
        assertThat(jdbc.queryForObject("SELECT phone_verified FROM users WHERE id=?",Boolean.class,u)).isFalse();
        assertThat(jdbc.queryForObject("SELECT phone FROM users WHERE id=?",String.class,u)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_roles WHERE user_id=? AND role='DRIVER'",Integer.class,u)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM wallets WHERE user_id=? AND main_balance=0 AND credit_used=0",Integer.class,u)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM consents WHERE user_id=? AND policy_id=? AND version=7",Integer.class,u,policy)).isOne();
        assertThat(jdbc.queryForObject("SELECT purpose FROM otp_codes WHERE id=?",String.class,id)).isEqualTo("EMAIL_VERIFIED");
        assertThat(call(BASE+"register",registration,null).getResponse().getStatus()).isEqualTo(401);
        String oldToken=passwordLogin(email,OLD);
        mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+oldToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.phoneMasked").doesNotExist());
        mvc.perform(get("/api/v1/me/dashboard").header("Authorization","Bearer "+oldToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.phone").doesNotExist());
        String smartId=jdbc.queryForObject("SELECT smart_id FROM users WHERE id=?",String.class,u);
        passwordLogin(smartId,OLD);
        assertThat(call("/api/v1/auth/login",Map.of("identifier","0900000002","password",OLD,"portal","GO"),null).getResponse().getStatus()).isEqualTo(401);

        // Multiple email-only Go accounts may coexist with SQL NULL phone.
        String secondEmail="registered-second@example.invalid";
        UUID secondId=challenge(call(BASE+"request",Map.of("email",secondEmail,"purpose","REGISTRATION","consentAccepted",true,"consentPolicyId",policy,"consentVersion",7),null));
        String secondCode=awaitCode(secondId);
        assertThat(call(BASE+"register",Map.of("challengeId",secondId,"email",secondEmail,"code",secondCode,
                "fullName","Synthetic Driver Two","password",OLD,"consentAccepted",true,"consentPolicyId",policy,"consentVersion",7),null)
                .getResponse().getStatus()).isEqualTo(201);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email IN (?,?) AND phone IS NULL AND NOT phone_verified",Integer.class,email,secondEmail)).isEqualTo(2);
        passwordLogin(secondEmail,OLD);

        // Control staff and Partner owner/staff phone rules remain required.
        jdbc.update("UPDATE users SET two_fa_enabled=TRUE,two_fa_secret_hash=? WHERE id=?",passwords.encode("123456"),admin);
        var adminLogin=call("/api/v1/auth/login",Map.of("identifier","policy-admin@example.invalid","password",OLD,"portal","CONTROL","totpCode","123456"),null);
        assertThat(adminLogin.getResponse().getStatus()).isEqualTo(200);
        String adminToken=json(adminLogin).path("accessToken").asText();
        var customerResponse=mvc.perform(get("/api/v1/super-admin/customers").header("Authorization","Bearer "+adminToken)).andReturn();
        assertThat(customerResponse.getResponse().getStatus()).isEqualTo(200);
        JsonNode customer=null;for(JsonNode item:json(customerResponse))if(item.path("userId").asText().equals(u.toString()))customer=item;
        assertThat(customer).isNotNull();assertThat(customer.path("phone").isNull()||customer.path("phone").isMissingNode()).isTrue();
        int lots=jdbc.queryForObject("SELECT count(*) FROM lots",Integer.class);
        var refused=call("/api/v1/super-admin/partners",Map.of("lotName","Synthetic rejected owner","ownerEmail",email,
                "ownerPhone","0900000011","motorbikeCapacity",20,"carCapacity",5),adminToken);
        assertThat(refused.getResponse().getStatus()).isEqualTo(422);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM lots",Integer.class)).isEqualTo(lots);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM user_roles WHERE user_id=? AND role='OWNER'",Integer.class,u)).isZero();
        assertThat(jdbc.queryForObject("SELECT phone FROM users WHERE id=?",String.class,u)).isNull();
        String ownerEmail="existing-owner@example.invalid";UUID owner=user(ownerEmail,"0900000012","DRIVER");
        var normalOwner=call("/api/v1/super-admin/partners",Map.of("lotName","Synthetic existing owner","ownerEmail",ownerEmail,
                "ownerPhone","0900000012","motorbikeCapacity",20,"carCapacity",5),adminToken);
        assertThat(normalOwner.getResponse().getStatus()).isEqualTo(200);
        UUID ownerLot=UUID.fromString(json(normalOwner).path("lotId").asText());
        assertThat(jdbc.queryForObject("SELECT phone FROM users WHERE id=?",String.class,owner)).isEqualTo("0900000012");
        var controlStaff=Map.of("fullName","Synthetic Staff","email","new-control-staff@example.invalid","role","SYS_SUPPORT");
        assertThat(call("/api/v1/super-admin/staff",controlStaff,adminToken).getResponse().getStatus()).isEqualTo(422);
        var controlWithPhone=new HashMap<String,Object>(controlStaff);controlWithPhone.put("phone","0900000013");
        assertThat(call("/api/v1/super-admin/staff",controlWithPhone,adminToken).getResponse().getStatus()).isEqualTo(200);
        var ownerLogin=call("/api/v1/auth/login",Map.of("identifier",ownerEmail,"password",OLD,"portal","PARTNER"),null);
        assertThat(ownerLogin.getResponse().getStatus()).isEqualTo(200);
        String ownerToken=json(ownerLogin).path("accessToken").asText();
        var partnerStaff=Map.of("fullName","Synthetic Guard","email","new-partner-staff@example.invalid","role","GUARD");
        String staffPath="/api/v1/partner/lots/"+ownerLot+"/staff";
        assertThat(call(staffPath,partnerStaff,ownerToken).getResponse().getStatus()).isEqualTo(422);
        var partnerWithPhone=new HashMap<String,Object>(partnerStaff);partnerWithPhone.put("phone","0900000014");
        assertThat(call(staffPath,partnerWithPhone,ownerToken).getResponse().getStatus()).isEqualTo(200);
        cooldown(email);
        UUID loginId=challenge(call(BASE+"request",Map.of("email",email,"purpose","LOGIN"),null));String loginCode=awaitCode(loginId);
        var body=Map.of("challengeId",loginId,"email",email,"code",loginCode);
        try(var pool=Executors.newFixedThreadPool(2)){
            var a=pool.submit(()->call(BASE+"login",body,null));var b=pool.submit(()->call(BASE+"login",body,null));
            var results=List.of(a.get(10,TimeUnit.SECONDS),b.get(10,TimeUnit.SECONDS));
            assertThat(results.stream().map(x->x.getResponse().getStatus()).toList()).containsExactlyInAnyOrder(200,401);
            var ok=results.stream().filter(x->x.getResponse().getStatus()==200).findFirst().orElseThrow();
            assertThat(json(ok).path("portal").asText()).isEqualTo("GO");
            assertThat(json(ok).path("roles").get(0).path("role").asText()).isEqualTo("DRIVER");
            assertThat(ok.getResponse().getHeader("Set-Cookie")).contains("HttpOnly");
        }
        cooldown(email);
        UUID resetId=challenge(call(BASE+"request",Map.of("email",email,"purpose","PASSWORD_RESET"),null));String resetCode=awaitCode(resetId);
        var reset=call(BASE+"reset-password",Map.of("challengeId",resetId,"email",email,"code",resetCode,"newPassword",NEW),null);
        assertThat(reset.getResponse().getStatus()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL",Integer.class,u)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM notifications WHERE user_id=? AND type='PASSWORD_RESET'",Integer.class,u)).isOne();
        mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+oldToken)).andExpect(status().isUnauthorized());
        assertThat(call("/api/v1/auth/login",Map.of("identifier",email,"password",OLD,"portal","GO"),null).getResponse().getStatus()).isEqualTo(401);
        passwordLogin(email,NEW);
        // A code issued under version 7 must not create an account using version 8.
        String policyRace="policy-race@example.invalid";
        UUID stalePolicy=challenge(call(BASE+"request",Map.of("email",policyRace,"purpose","REGISTRATION","consentAccepted",true,"consentPolicyId",policy,"consentVersion",7),null));
        String staleCode=awaitCode(stalePolicy);UUID nextPolicy=UUID.randomUUID();
        jdbc.update("INSERT INTO system_settings(id,key,version,value,changed_by) VALUES(?,'GO_REGISTRATION_PRIVACY_POLICY',8,?::jsonb,?)",
                nextPolicy,"{\"title\":\"Synthetic policy v8\",\"text\":\"Synthetic revised notice\"}",admin);
        var staleRegistration=Map.of("challengeId",stalePolicy,"email",policyRace,"code",staleCode,"fullName","Synthetic Driver",
                "password",OLD,"consentAccepted",true,"consentPolicyId",nextPolicy,"consentVersion",8);
        assertThat(call(BASE+"register",staleRegistration,null).getResponse().getStatus()).isEqualTo(401);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM users WHERE email=?",Integer.class,policyRace)).isZero();
    }

    @Test void legacyEnrollmentAndPrivilegedNoMail() throws Exception {
        String email="legacy@example.invalid";UUID u=user(email,"0900000003","DRIVER");
        UUID privileged=user("privileged@example.invalid","0900000004","SYS_ADMIN");
        jdbc.update("INSERT INTO user_roles(user_id,role,status) VALUES(?,'DRIVER','ACTIVE')",privileged);
        UUID a=challenge(call(BASE+"request",Map.of("email",email,"purpose","LOGIN"),null));
        UUID b=challenge(call(BASE+"request",Map.of("email","privileged@example.invalid","purpose","PASSWORD_RESET"),null));
        UUID c=challenge(call(BASE+"request",Map.of("email","absent@example.invalid","purpose","LOGIN"),null));
        // Requests queue work asynchronously. Never send to unverified/multi-role/missing users.
        Thread.sleep(500);
        assertThat(codes.keySet()).doesNotContain(a,b,c);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE id IN (?,?,?)",Integer.class,a,b,c)).isZero();
        String token=passwordLogin(email,OLD);
        mvc.perform(get("/api/v1/me/email-otp/status").header("Authorization","Bearer "+token)).andExpect(status().isOk()).andExpect(jsonPath("$.verified").value(false));
        assertThat(call("/api/v1/me/email-otp/enroll/request",Map.of("currentPassword","wrong"),token).getResponse().getStatus()).isEqualTo(401);
        UUID enroll=challenge(call("/api/v1/me/email-otp/enroll/request",Map.of("currentPassword",OLD),token));String code=awaitCode(enroll);
        assertThat(call("/api/v1/me/email-otp/enroll/complete",Map.of("challengeId",enroll,"code",code,"currentPassword",OLD),token).getResponse().getStatus()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE user_id=? AND purpose='EMAIL_VERIFIED'",Integer.class,u)).isOne();
        cooldown(email);
        UUID loginId=challenge(call(BASE+"request",Map.of("email",email,"purpose","LOGIN"),null));
        String loginCode=awaitCode(loginId);
        assertThat(call(BASE+"reset-password",Map.of("challengeId",loginId,"email",email,"code",loginCode,"newPassword",NEW),null)
                .getResponse().getStatus()).isEqualTo(401);
        assertThat(call(BASE+"login",Map.of("challengeId",loginId,"email",email,"code",loginCode),null).getResponse().getStatus()).isEqualTo(200);
        // Grant changes between issue and consume must not bypass privileged authentication.
        cooldown(email);
        UUID beforeChange=challenge(call(BASE+"request",Map.of("email",email,"purpose","LOGIN"),null));
        String beforeCode=awaitCode(beforeChange);
        jdbc.update("INSERT INTO user_roles(user_id,role,status) VALUES(?,'SYS_SUPPORT','ACTIVE')",u);
        assertThat(call(BASE+"login",Map.of("challengeId",beforeChange,"email",email,"code",beforeCode),null).getResponse().getStatus()).isEqualTo(401);
    }

    @Test void enabledOtpRequiresExactOriginAndMixedCaseCollisionNeverSends() throws Exception {
        String body="{\"email\":\"absent@example.invalid\",\"purpose\":\"LOGIN\"}";
        mvc.perform(post(BASE+"request").contentType("application/json").content(body))
                .andExpect(status().isForbidden());
        mvc.perform(post(BASE+"request").header("Origin","http://localhost:3003").header("Sec-Fetch-Site","cross-site")
                        .contentType("application/json").content(body)).andExpect(status().isForbidden());
        mvc.perform(post(BASE+"request").header("Origin","https://untrusted.example.invalid").header("Sec-Fetch-Site","same-origin")
                        .contentType("application/json").content(body)).andExpect(status().isForbidden());
        String mixed="collision@example.invalid";
        UUID first=user(mixed,"0900000009","DRIVER");
        user("COLLISION@example.invalid","0900000010","DRIVER");
        jdbc.update("""
                INSERT INTO otp_codes(user_id,destination,purpose,code_hash,created_at,expires_at,used_at)
                VALUES(?,?,'EMAIL_VERIFIED','synthetic-marker',now()-interval '2 minutes',now(),now()-interval '2 minutes')
                """,first,mixed);
        UUID id=challenge(call(BASE+"request",Map.of("email",mixed,"purpose","LOGIN"),null));
        Thread.sleep(500);
        assertThat(codes).doesNotContainKey(id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE id=?",Integer.class,id)).isZero();
    }

    @Test void resetSerializesGoPasswordLoginAndRefreshBeforeSessionMint() throws Exception {
        String email="race@example.invalid";UUID userId=user(email,"0900000005","DRIVER");
        // Explicit synthetic previously verified binding; enrollment behavior is tested separately.
        jdbc.update("""
                INSERT INTO otp_codes(user_id,destination,purpose,code_hash,created_at,expires_at,used_at)
                VALUES(?,?,'EMAIL_VERIFIED','synthetic-marker',now()-interval '2 minutes',now(),now()-interval '2 minutes')
                """,userId,email);
        var existing=call("/api/v1/auth/login",Map.of("identifier",email,"password",OLD,"portal","GO"),null);
        assertThat(existing.getResponse().getStatus()).isEqualTo(200);
        String raw=existing.getResponse().getHeader("Set-Cookie").split(";",2)[0].split("=",2)[1];
        UUID resetId=challenge(call(BASE+"request",Map.of("email",email,"purpose","PASSWORD_RESET"),null));
        String code=awaitCode(resetId);
        try(var lock=Objects.requireNonNull(jdbc.getDataSource()).getConnection();var pool=Executors.newFixedThreadPool(3)){
            lock.setAutoCommit(false);
            try(var stmt=lock.prepareStatement("SELECT id FROM users WHERE id=? FOR UPDATE")){
                stmt.setObject(1,userId);stmt.execute();
                var reset=pool.submit(()->call(BASE+"reset-password",Map.of("challengeId",resetId,"email",email,"code",code,"newPassword",NEW),null));
                waitForAccountWaiters(1);
                var login=pool.submit(()->call("/api/v1/auth/login",Map.of("identifier",email,"password",OLD,"portal","GO"),null));
                var refresh=pool.submit(()->call("/api/v1/auth/refresh",Map.of("refreshToken",raw),null));
                waitForAccountWaiters(3); // all three must block on users, never acquire auth_sessions first
                lock.commit();
                assertThat(reset.get(15,TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(200);
                assertThat(login.get(15,TimeUnit.SECONDS).getResponse().getStatus()).isIn(200,401);
                assertThat(refresh.get(15,TimeUnit.SECONDS).getResponse().getStatus()).isIn(200,401);
            } finally {lock.rollback();}
        }
        // If password or refresh won before reset, it is still revoked by reset. If after,
        // its old credential/token fails. There is no surviving pre-reset session.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL",Integer.class,userId)).isZero();
        assertThat(call("/api/v1/auth/login",Map.of("identifier",email,"password",OLD,"portal","GO"),null).getResponse().getStatus()).isEqualTo(401);
        passwordLogin(email,NEW);
    }

    @Test void resetBeforeInFlightChangePasswordCannotOverwriteReset() throws Exception {
        resetVsChangePassword(true,"reset-first@example.invalid","0900000007");
    }

    @Test void changePasswordBeforeResetIsSupersededAndSessionRevoked() throws Exception {
        resetVsChangePassword(false,"change-first@example.invalid","0900000008");
    }

    void resetVsChangePassword(boolean resetFirst,String email,String phone) throws Exception {
        UUID userId=user(email,phone,"DRIVER");
        jdbc.update("""
                INSERT INTO otp_codes(user_id,destination,purpose,code_hash,created_at,expires_at,used_at)
                VALUES(?,?,'EMAIL_VERIFIED','synthetic-marker',now()-interval '2 minutes',now(),now()-interval '2 minutes')
                """,userId,email);
        String token=passwordLogin(email,OLD);
        UUID resetId=challenge(call(BASE+"request",Map.of("email",email,"purpose","PASSWORD_RESET"),null));
        String code=awaitCode(resetId);
        var resetBody=Map.of("challengeId",resetId,"email",email,"code",code,"newPassword",NEW);
        var changeBody=Map.of("currentPassword",OLD,"newPassword","RaceChangePass9");
        try(var lock=Objects.requireNonNull(jdbc.getDataSource()).getConnection();var pool=Executors.newFixedThreadPool(2)){
            lock.setAutoCommit(false);
            try(var stmt=lock.prepareStatement("SELECT id FROM users WHERE id=? FOR UPDATE")){
                stmt.setObject(1,userId);stmt.execute();
                Future<MvcResult> reset, change;
                if(resetFirst) {
                    reset=pool.submit(()->call(BASE+"reset-password",resetBody,null));
                    waitForAccountWaiters(1);
                    change=pool.submit(()->call("/api/v1/me/change-password",changeBody,token));
                } else {
                    change=pool.submit(()->call("/api/v1/me/change-password",changeBody,token));
                    waitForAccountWaiters(1);
                    reset=pool.submit(()->call(BASE+"reset-password",resetBody,null));
                }
                waitForAccountWaiters(2);
                lock.commit();
                assertThat(reset.get(15,TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(200);
                assertThat(change.get(15,TimeUnit.SECONDS).getResponse().getStatus()).isEqualTo(resetFirst?401:200);
            } finally {lock.rollback();}
        }
        String hash=jdbc.queryForObject("SELECT password_hash FROM users WHERE id=?",String.class,userId);
        assertThat(passwords.matches(NEW,hash)).isTrue();
        assertThat(passwords.matches("RaceChangePass9",hash)).isFalse();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL",Integer.class,userId)).isZero();
        mvc.perform(get("/api/v1/auth/me").header("Authorization","Bearer "+token)).andExpect(status().isUnauthorized());
    }

    void waitForAccountWaiters(int number) throws Exception {
        long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);
        while(System.nanoTime()<until) {
            Integer n=jdbc.queryForObject("""
                    SELECT count(*) FROM pg_stat_activity WHERE datname=current_database()
                    AND wait_event_type='Lock' AND query ILIKE '%users%' AND query ILIKE '%for%update%'
                    """,Integer.class);
            if(n!=null && n>=number)return;
            Thread.sleep(25);
        }
        throw new AssertionError("Expected "+number+" GO account lock waiters");
    }

    @Test void nullablePhoneMigrationUpgradesPopulatedV013AndRetainsUniqueness() throws Exception {
        try(var conn=java.sql.DriverManager.getConnection(pg.getJdbcUrl("postgres","postgres"),"postgres","postgres");
            var stmt=conn.createStatement()) {stmt.execute("CREATE DATABASE phone_nullable_probe");}
        String url=pg.getJdbcUrl("postgres","phone_nullable_probe");
        var config=org.flywaydb.core.Flyway.configure().dataSource(url,"postgres","postgres").locations("classpath:db/migration");
        config.target("013").load().migrate();
        var probe=new JdbcTemplate(new org.springframework.jdbc.datasource.DriverManagerDataSource(url,"postgres","postgres"));
        UUID legacy=UUID.randomUUID();
        probe.update("""
                INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,phone_verified)
                VALUES(?,'legacy-phone@example.invalid','0900000020','SP-LEGACY','Synthetic legacy','synthetic-hash',TRUE)
                """,legacy);
        org.flywaydb.core.Flyway.configure().dataSource(url,"postgres","postgres").locations("classpath:db/migration").load().migrate();
        assertThat(probe.queryForObject("SELECT phone FROM users WHERE id=?",String.class,legacy)).isEqualTo("0900000020");
        assertThat(probe.queryForObject("SELECT phone_verified FROM users WHERE id=?",Boolean.class,legacy)).isTrue();
        probe.update("""
                INSERT INTO users(email,phone,smart_id,full_name,password_hash,phone_verified)
                VALUES('one@example.invalid',NULL,'SP-NULL1','Synthetic one','synthetic-hash',FALSE),
                      ('two@example.invalid',NULL,'SP-NULL2','Synthetic two','synthetic-hash',FALSE)
                """);
        assertThat(probe.queryForObject("SELECT count(*) FROM users WHERE phone IS NULL",Integer.class)).isEqualTo(2);
        assertThatThrownBy(()->probe.update("""
                INSERT INTO users(email,phone,smart_id,full_name,password_hash)
                VALUES('duplicate@example.invalid','0900000020','SP-DUP','Synthetic duplicate','synthetic-hash')
                """)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThatThrownBy(()->probe.update("""
                INSERT INTO users(email,phone,smart_id,full_name,password_hash,phone_verified)
                VALUES('bad@example.invalid',NULL,'SP-BAD','Synthetic bad','synthetic-hash',TRUE)
                """)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
    }

    @Test void foundationExpiryAttemptsThrottleAndFailedDelivery() {
        String email="attempt@example.invalid";
        var issued=otp.issue(email,REGISTRATION_PURPOSE,null);
        assertThat(issued.status()).isEqualTo(EmailOtpService.IssueStatus.ACCEPTED);
        UUID id=issued.challengeId();String code=codes.get(id);
        String wrong=code.equals("000000")?"111111":"000000";
        assertThat(otp.issue(email,REGISTRATION_PURPOSE,null).status()).isEqualTo(EmailOtpService.IssueStatus.RATE_LIMITED);
        for(int i=0;i<5;i++) assertThat(otp.consume(id,email,REGISTRATION_PURPOSE,null,wrong)).isEqualTo(EmailOtpService.Verification.INVALID);
        assertThat(otp.consume(id,email,REGISTRATION_PURPOSE,null,code)).isEqualTo(EmailOtpService.Verification.INVALID);
        assertThat(jdbc.queryForObject("SELECT attempts FROM otp_codes WHERE id=?",Integer.class,id)).isEqualTo(5);
        var expired=otp.issue("expired@example.invalid",REGISTRATION_PURPOSE,null);
        jdbc.update("UPDATE otp_codes SET expires_at=now()-interval '1 second' WHERE id=?",expired.challengeId());
        assertThat(otp.consume(expired.challengeId(),"expired@example.invalid",REGISTRATION_PURPOSE,null,codes.get(expired.challengeId()))).isEqualTo(EmailOtpService.Verification.INVALID);
        when(sender.send(any(),eq("failed@example.invalid"),anyString())).thenReturn(false);
        assertThat(otp.issue("failed@example.invalid",REGISTRATION_PURPOSE,null).status()).isEqualTo(EmailOtpService.IssueStatus.UNAVAILABLE);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM otp_codes WHERE destination='failed@example.invalid' AND used_at IS NULL",Integer.class)).isZero();
        assertThat(otp.issue("failed@example.invalid",REGISTRATION_PURPOSE,null).status()).isEqualTo(EmailOtpService.IssueStatus.RATE_LIMITED);
        var disabled=new EmailOtpService(jdbc,manager,clock,sender,false,"");
        assertThat(disabled.issue("disabled@example.invalid",REGISTRATION_PURPOSE,null).status()).isEqualTo(EmailOtpService.IssueStatus.UNAVAILABLE);
        assertThatThrownBy(()->new EmailOtpService(jdbc,manager,clock,sender,true,"")).isInstanceOf(IllegalStateException.class);
    }
    static final EmailOtpService.Purpose REGISTRATION_PURPOSE=EmailOtpService.Purpose.REGISTRATION;
}