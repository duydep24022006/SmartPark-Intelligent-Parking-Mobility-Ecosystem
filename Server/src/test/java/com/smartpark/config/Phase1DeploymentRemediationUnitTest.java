package com.smartpark.config;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.TotpService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.entity.UserEntity;
import com.smartpark.modules.identity.entity.UserRoleEntity;
import com.smartpark.modules.identity.repository.AuthSessionRepository;
import com.smartpark.modules.identity.repository.UserRepository;
import com.smartpark.modules.identity.repository.UserRoleRepository;
import com.smartpark.modules.identity.service.AuthService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class Phase1DeploymentRemediationUnitTest {

    // RFC 6238 Appendix B official SHA-1 test seed ("12345678901234567890" in Base32)
    private static final String RFC6238_TEST_BASE32 = rfc6238Seed();
    private static String rfc6238Seed() {
        byte[] bytes = new byte[20];
        for (int i=0;i<bytes.length;i++) bytes[i]=(byte)('1'+i%10);
        for (int i=9;i<bytes.length;i+=10) bytes[i]=(byte)'0';
        String alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        StringBuilder result=new StringBuilder();
        int bits=0,buffer=0;
        for(byte value:bytes) {
            buffer=(buffer<<8)|(value&255);bits+=8;
            while(bits>=5) { bits-=5; result.append(alphabet.charAt((buffer>>bits)&31)); }
        }
        if(bits>0)result.append(alphabet.charAt((buffer<<(5-bits))&31));
        return result.toString();
    }
    private static String randomTotpSeed() {
        String alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        java.security.SecureRandom random=new java.security.SecureRandom();
        return random.ints(32,0,alphabet.length()).collect(StringBuilder::new,
                (out,index)->out.append(alphabet.charAt(index)),StringBuilder::append).toString();
    }
    private static final String TEST_AES_KEY = UUID.randomUUID().toString();
    private static final String AUTH_TOTP_SEED = randomTotpSeed();
    private static final String AUTH_PASSWORD = UUID.randomUUID().toString();
    private static final String BOOTSTRAP_PASSWORD = UUID.randomUUID().toString()+"Aa1!";
    private static final String WEAK_SAMPLE = "password"+UUID.randomUUID();
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.ofEpochSecond(1_767_000_000L), ZoneOffset.UTC);

    @Test
    void corsPropertiesRejectsWildcardsAndNormalizesProductionDomains() {
        CorsProperties valid = new CorsProperties(List.of(
                " https://control.smartpark.example/ ",
                "https://partner.smartpark.example",
                "https://go.smartpark.example/",
                "   "
        ));
        assertThat(valid.allowedOrigins()).containsExactly(
                "https://control.smartpark.example",
                "https://partner.smartpark.example",
                "https://go.smartpark.example"
        );

        assertThatThrownBy(() -> new CorsProperties(List.of("*")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("wildcard");

        assertThatThrownBy(() -> new CorsProperties(List.of("https://*.smartpark.example")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("wildcard");

        assertThatThrownBy(() -> new CorsProperties(List.of("ftp://smartpark.example")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("http:// or https://");
    }

    @Test
    void totpServiceFollowsRfc6238VectorsEncryptsWithAesGcmAndBlocksReplay() {
        assertThatThrownBy(() -> new TotpService("too-short-key"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("at least 32 bytes");

        TotpService totp = new TotpService(TEST_AES_KEY);
        // Official RFC 6238 SHA-1 vectors (6-digit truncation of 8-digit vectors: 94287082 -> 287082, 07081804 -> 081804)
        assertThat(totp.generateCode(RFC6238_TEST_BASE32, Instant.ofEpochSecond(59L))).isEqualTo("287082");
        assertThat(totp.generateCode(RFC6238_TEST_BASE32, Instant.ofEpochSecond(1_111_111_109L))).isEqualTo("081804");

        String encrypted = totp.encryptSecret(RFC6238_TEST_BASE32);
        assertThat(encrypted).startsWith(TotpService.ENCRYPTED_PREFIX);
        assertThat(encrypted).doesNotContain(RFC6238_TEST_BASE32);

        UUID userId = UUID.randomUUID();
        Instant now = Instant.ofEpochSecond(1_767_000_000L);
        String currentCode = totp.generateCode(RFC6238_TEST_BASE32, now);
        String prevStepCode = totp.generateCode(RFC6238_TEST_BASE32, now.minusSeconds(30));
        String tooOldCode = totp.generateCode(RFC6238_TEST_BASE32, now.minusSeconds(60));

        // First use of current code succeeds
        assertThat(totp.verifyCode(userId, encrypted, currentCode, now)).isTrue();
        // Immediate replay of exact same code/step is rejected
        assertThat(totp.verifyCode(userId, encrypted, currentCode, now)).isFalse();
        // Adjacent -30s skew step still passes once
        assertThat(totp.verifyCode(userId, encrypted, prevStepCode, now)).isTrue();
        // Outside +-30s skew window is rejected
        assertThat(totp.verifyCode(userId, encrypted, tooOldCode, now)).isFalse();
    }

    @Test
    void authServiceInProdAcceptsDynamicRfc6238TotpRejectsReplayAndLocksAfterFiveFailures() {
        UserRepository userRepo = mock(UserRepository.class);
        UserRoleRepository roleRepo = mock(UserRoleRepository.class);
        AuthSessionRepository sessionRepo = mock(AuthSessionRepository.class);
        PasswordEncoder encoder = new BCryptPasswordEncoder(4);
        JwtService jwtService = new JwtService(
                new JwtProperties("smartpark-server", UUID.randomUUID().toString(), 600, 3600, "sp_refresh_token", true),
                FIXED_CLOCK
        );
        AuditService audit = mock(AuditService.class);
        TotpService totp = new TotpService(TEST_AES_KEY);

        UUID adminId = UUID.randomUUID();
        String encryptedTotp = totp.encryptSecret(AUTH_TOTP_SEED);
        UserEntity admin = new UserEntity(
                adminId, FIXED_CLOCK.instant(), "ops.admin@example.invalid", String.format(java.util.Locale.ROOT, "%010d", 1), "SP-ADM-001",
                "Ops Admin", encoder.encode(AUTH_PASSWORD), "ACTIVE", true, true, encryptedTotp
        );
        when(userRepo.findGoByIdentifierForUpdate("ops.admin@example.invalid")).thenReturn(Optional.of(admin));
        when(roleRepo.findByUserIdAndStatus(adminId, "ACTIVE")).thenReturn(List.of(
                new UserRoleEntity(UUID.randomUUID(), FIXED_CLOCK.instant(), adminId, null, RoleName.SYS_ADMIN, "ACTIVE")
        ));

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        AuthService prodAuthService = new AuthService(
                userRepo, roleRepo, sessionRepo, encoder, jwtService, audit, FIXED_CLOCK,
                new SandboxSecurityProperties(false, false), prodEnv, totp
        );

        String validCode = totp.generateCode(AUTH_TOTP_SEED, FIXED_CLOCK.instant());
        String wrongCode = java.util.stream.IntStream.range(0, 4).mapToObj(n -> String.format(java.util.Locale.ROOT,"%06d",n))
                .filter(value -> java.util.stream.LongStream.of(-30,0,30).noneMatch(offset -> value.equals(totp.generateCode(AUTH_TOTP_SEED,FIXED_CLOCK.instant().plusSeconds(offset)))))
                .findFirst().orElseThrow();

        // 1. Valid dynamic RFC 6238 TOTP passes under prod profile
        AuthService.LoginResult loginResult = prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@example.invalid", AUTH_PASSWORD, PortalType.CONTROL, validCode, "Control-Web"
        ));
        assertThat(loginResult.response().accessToken()).isNotBlank();
        assertThat(loginResult.rawRefreshToken()).isNotBlank();

        // 2. Replaying the same TOTP code immediately fails with TWO_FA_REQUIRED
        assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@example.invalid", AUTH_PASSWORD, PortalType.CONTROL, validCode, "Control-Web"
        ))).isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.TWO_FA_REQUIRED);

        // 3. Four more wrong TOTP attempts (total 5) trigger ACCOUNT_LOCKED
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                    "ops.admin@example.invalid", AUTH_PASSWORD, PortalType.CONTROL, wrongCode, "Control-Web"
            ))).isInstanceOf(ApiException.class)
                    .extracting(e -> ((ApiException) e).errorCode())
                    .isEqualTo(ErrorCode.TWO_FA_REQUIRED);
        }
        assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@example.invalid", AUTH_PASSWORD, PortalType.CONTROL, wrongCode, "Control-Web"
        ))).isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.ACCOUNT_LOCKED);
    }

    @Test
    void productionAdminBootstrapRunnerCreatesEncryptedAdminOnceAndFailsClosedOnWeakInput() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        PasswordEncoder encoder = new BCryptPasswordEncoder(4);
        TotpService totp = new TotpService(TEST_AES_KEY);
        AuditService audit = mock(AuditService.class);

        // 1. Already has active SYS_ADMIN -> strict idempotent no-op
        when(jdbc.queryForObject(anyString(), eq(Long.class))).thenReturn(1L);
        MockEnvironment emptyEnv = new MockEnvironment();
        new ProductionAdminBootstrapRunner(jdbc, encoder, totp, audit, emptyEnv, FIXED_CLOCK).run(null);
        verify(jdbc, never()).update(anyString(), any(Object[].class));

        // 2. Empty DB + weak/sample password -> fails closed
        when(jdbc.queryForObject(anyString(), eq(Long.class))).thenReturn(0L);
        MockEnvironment weakEnv = new MockEnvironment()
                .withProperty(ProductionAdminBootstrapRunner.ENV_EMAIL, "admin@example.invalid")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PHONE, String.format(java.util.Locale.ROOT, "%010d", 2))
                .withProperty(ProductionAdminBootstrapRunner.ENV_FULL_NAME, "System Admin")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PASSWORD, WEAK_SAMPLE)
                .withProperty(ProductionAdminBootstrapRunner.ENV_TOTP_SECRET, AUTH_TOTP_SEED);
        assertThatThrownBy(() -> new ProductionAdminBootstrapRunner(jdbc, encoder, totp, audit, weakEnv, FIXED_CLOCK).run(null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("weak or default");

        // 3. Empty DB + strong credentials -> creates user with encrypted TOTP + SYS_ADMIN role + audit
        MockEnvironment strongEnv = new MockEnvironment()
                .withProperty(ProductionAdminBootstrapRunner.ENV_EMAIL, "root.ops@example.invalid")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PHONE, String.format(java.util.Locale.ROOT, "%010d", 3))
                .withProperty(ProductionAdminBootstrapRunner.ENV_FULL_NAME, "Root Operator")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PASSWORD, BOOTSTRAP_PASSWORD)
                .withProperty(ProductionAdminBootstrapRunner.ENV_TOTP_SECRET, AUTH_TOTP_SEED);
        new ProductionAdminBootstrapRunner(jdbc, encoder, totp, audit, strongEnv, FIXED_CLOCK).run(null);

        ArgumentCaptor<Object[]> argsCaptor = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, times(2)).update(anyString(), argsCaptor.capture());
        Object[] userInsertArgs = argsCaptor.getAllValues().get(0);
        String storedPasswordHash = (String) userInsertArgs[6];
        String storedEncryptedTotp = (String) userInsertArgs[7];
        assertThat(encoder.matches(BOOTSTRAP_PASSWORD, storedPasswordHash)).isTrue();
        assertThat(storedEncryptedTotp).startsWith(TotpService.ENCRYPTED_PREFIX);
        assertThat(storedEncryptedTotp).doesNotContain(AUTH_TOTP_SEED);
        verify(audit).record(any(), eq(null), eq("SYSTEM_ADMIN_BOOTSTRAPPED"), eq("USER"), any(), eq(null), any(), anyString());
    }

    @Test
    void prodProfileConfigAndMavenWrapperMeetDeploymentInvariants() throws Exception {
        // Verify Server/mvnw uses pure LF (no CRLF) for Linux Docker & GitHub Actions builds
        Path mvnwPath = Path.of("mvnw");
        if (Files.exists(mvnwPath)) {
            byte[] bytes = Files.readAllBytes(mvnwPath);
            boolean hasCrlf = false;
            for (int i = 0; i < bytes.length - 1; i++) {
                if (bytes[i] == '\r' && bytes[i + 1] == '\n') {
                    hasCrlf = true;
                    break;
                }
            }
            assertThat(hasCrlf).as("Server/mvnw must use LF line endings").isFalse();
        }

        // Verify application-prod.yml enforces Neon-safe HikariCP, disabled sandbox/swagger/redis-health, no localhost CORS
        String prodYaml = Files.readString(Path.of("src/main/resources/application-prod.yml"), StandardCharsets.UTF_8);
        assertThat(prodYaml).contains("minimum-idle: ${HIKARI_MIN_IDLE:0}");
        assertThat(prodYaml).contains("keepalive-time: 0");
        assertThat(prodYaml).contains("RedisAutoConfiguration");
        assertThat(prodYaml).contains("refresh-cookie-secure: true");
        assertThat(prodYaml).doesNotContain("http://localhost:");
    }
}
