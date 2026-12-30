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
    private static final String RFC6238_TEST_BASE32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    private static final String TEST_AES_KEY = "unit-test-only-totp-aes-256-gcm-encryption-key-32-bytes";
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
                new JwtProperties("smartpark-server", "0123456789abcdef0123456789abcdef", 600, 3600, "sp_refresh_token", true),
                FIXED_CLOCK
        );
        AuditService audit = mock(AuditService.class);
        TotpService totp = new TotpService(TEST_AES_KEY);

        UUID adminId = UUID.randomUUID();
        String encryptedTotp = totp.encryptSecret(RFC6238_TEST_BASE32);
        UserEntity admin = new UserEntity(
                adminId, FIXED_CLOCK.instant(), "ops.admin@smartpark.example", "0909000999", "SP-ADM-001",
                "Ops Admin", encoder.encode("V3ry$tr0ng#ProdPass99"), "ACTIVE", true, true, encryptedTotp
        );
        when(userRepo.findByIdentifier("ops.admin@smartpark.example")).thenReturn(Optional.of(admin));
        when(roleRepo.findByUserIdAndStatus(adminId, "ACTIVE")).thenReturn(List.of(
                new UserRoleEntity(UUID.randomUUID(), FIXED_CLOCK.instant(), adminId, null, RoleName.SYS_ADMIN, "ACTIVE")
        ));

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        AuthService prodAuthService = new AuthService(
                userRepo, roleRepo, sessionRepo, encoder, jwtService, audit, FIXED_CLOCK,
                new SandboxSecurityProperties(false, false), prodEnv, totp
        );

        String validCode = totp.generateCode(RFC6238_TEST_BASE32, FIXED_CLOCK.instant());

        // 1. Valid dynamic RFC 6238 TOTP passes under prod profile
        AuthService.LoginResult loginResult = prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@smartpark.example", "V3ry$tr0ng#ProdPass99", PortalType.CONTROL, validCode, "Control-Web"
        ));
        assertThat(loginResult.response().accessToken()).isNotBlank();
        assertThat(loginResult.rawRefreshToken()).isNotBlank();

        // 2. Replaying the same TOTP code immediately fails with TWO_FA_REQUIRED
        assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@smartpark.example", "V3ry$tr0ng#ProdPass99", PortalType.CONTROL, validCode, "Control-Web"
        ))).isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.TWO_FA_REQUIRED);

        // 3. Four more wrong TOTP attempts (total 5) trigger ACCOUNT_LOCKED
        for (int i = 0; i < 3; i++) {
            assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                    "ops.admin@smartpark.example", "V3ry$tr0ng#ProdPass99", PortalType.CONTROL, "000000", "Control-Web"
            ))).isInstanceOf(ApiException.class)
                    .extracting(e -> ((ApiException) e).errorCode())
                    .isEqualTo(ErrorCode.TWO_FA_REQUIRED);
        }
        assertThatThrownBy(() -> prodAuthService.login(new AuthDtos.LoginRequest(
                "ops.admin@smartpark.example", "V3ry$tr0ng#ProdPass99", PortalType.CONTROL, "000000", "Control-Web"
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
                .withProperty(ProductionAdminBootstrapRunner.ENV_EMAIL, "admin@smartpark.example")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PHONE, "0909123456")
                .withProperty(ProductionAdminBootstrapRunner.ENV_FULL_NAME, "System Admin")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PASSWORD, "SmartPark@2026")
                .withProperty(ProductionAdminBootstrapRunner.ENV_TOTP_SECRET, RFC6238_TEST_BASE32);
        assertThatThrownBy(() -> new ProductionAdminBootstrapRunner(jdbc, encoder, totp, audit, weakEnv, FIXED_CLOCK).run(null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("weak or default");

        // 3. Empty DB + strong credentials -> creates user with encrypted TOTP + SYS_ADMIN role + audit
        MockEnvironment strongEnv = new MockEnvironment()
                .withProperty(ProductionAdminBootstrapRunner.ENV_EMAIL, "root.ops@smartpark.example")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PHONE, "0909888777")
                .withProperty(ProductionAdminBootstrapRunner.ENV_FULL_NAME, "Root Operator")
                .withProperty(ProductionAdminBootstrapRunner.ENV_PASSWORD, "K9!mP4#xQ2@zL8vR")
                .withProperty(ProductionAdminBootstrapRunner.ENV_TOTP_SECRET, RFC6238_TEST_BASE32);
        new ProductionAdminBootstrapRunner(jdbc, encoder, totp, audit, strongEnv, FIXED_CLOCK).run(null);

        ArgumentCaptor<Object[]> argsCaptor = ArgumentCaptor.forClass(Object[].class);
        verify(jdbc, times(2)).update(anyString(), argsCaptor.capture());
        Object[] userInsertArgs = argsCaptor.getAllValues().get(0);
        String storedPasswordHash = (String) userInsertArgs[6];
        String storedEncryptedTotp = (String) userInsertArgs[7];
        assertThat(encoder.matches("K9!mP4#xQ2@zL8vR", storedPasswordHash)).isTrue();
        assertThat(storedEncryptedTotp).startsWith(TotpService.ENCRYPTED_PREFIX);
        assertThat(storedEncryptedTotp).doesNotContain(RFC6238_TEST_BASE32);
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
