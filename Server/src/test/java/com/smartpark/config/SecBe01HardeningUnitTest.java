package com.smartpark.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.controller.AuthController;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.entity.UserEntity;
import com.smartpark.modules.identity.entity.UserRoleEntity;
import com.smartpark.modules.identity.repository.AuthSessionRepository;
import com.smartpark.modules.identity.repository.UserRepository;
import com.smartpark.modules.identity.repository.UserRoleRepository;
import com.smartpark.modules.identity.service.AuthService;
import com.smartpark.modules.lot.dto.request.ToggleMaintenanceRequest;
import com.smartpark.modules.lot.service.ControlOperationsService;
import com.smartpark.modules.parking.service.ParkingOccupancyQueryPort;
import com.smartpark.modules.wallet.dto.request.TopupWalletRequest;
import com.smartpark.modules.wallet.dto.response.SmartPassQrResponse;
import com.smartpark.modules.wallet.service.GoCustomerService;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.password.PasswordEncoder;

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
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class SecBe01HardeningUnitTest {
    private static final String FIXTURE_PASSWORD = UUID.randomUUID().toString();
    private static final String FIXTURE_HASH = UUID.randomUUID().toString();
    private static final String FIXTURE_STATIC_TOTP_HASH = UUID.randomUUID().toString();

    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-12-28T06:00:00Z"), ZoneOffset.UTC);

    @Test
    void sandboxPropertiesForceDisableSandboxAndSwaggerUnderProdProfile() {
        SandboxSecurityProperties misconfigured = new SandboxSecurityProperties(true, true);

        MockEnvironment devEnv = new MockEnvironment();
        devEnv.setActiveProfiles("dev");
        assertThat(misconfigured.isSandboxAllowed(devEnv)).isTrue();
        assertThat(misconfigured.isSwaggerAllowed(devEnv)).isTrue();

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        assertThat(misconfigured.isSandboxAllowed(prodEnv)).isFalse();
        assertThat(misconfigured.isSwaggerAllowed(prodEnv)).isFalse();

        MockEnvironment productionEnv = new MockEnvironment();
        productionEnv.setActiveProfiles("production");
        assertThat(misconfigured.isSandboxAllowed(productionEnv)).isFalse();
        assertThat(misconfigured.isSwaggerAllowed(productionEnv)).isFalse();
    }

    @Test
    void refreshEndpointBlocksCrossSiteCsrfOriginsAndAllowsConfiguredOrigin() {
        AuthService authService = mock(AuthService.class);
        TenantAuthorizationService authz = mock(TenantAuthorizationService.class);
        JwtProperties jwtProps = new JwtProperties("smartpark-server", UUID.randomUUID().toString(), 600, 3600, "sp_refresh_token", true);
        CorsProperties corsProps = new CorsProperties(List.of("http://localhost:3003"));
        AuthController controller = new AuthController(authService, authz, jwtProps, corsProps);

        // Untrusted Origin -> 403 FORBIDDEN
        MockHttpServletRequest evilOriginReq = new MockHttpServletRequest();
        evilOriginReq.addHeader(HttpHeaders.ORIGIN, "https://evil.attacker.example");
        assertThatThrownBy(() -> controller.refresh(null, evilOriginReq, new MockHttpServletResponse()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.FORBIDDEN);

        // Missing Origin but Sec-Fetch-Site: cross-site -> 403 FORBIDDEN
        MockHttpServletRequest crossSiteReq = new MockHttpServletRequest();
        crossSiteReq.addHeader("Sec-Fetch-Site", "cross-site");
        assertThatThrownBy(() -> controller.refresh(null, crossSiteReq, new MockHttpServletResponse()))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.FORBIDDEN);

        // Trusted Origin -> delegates cleanly
        AuthDtos.AuthTokenResponse tokenRes = new AuthDtos.AuthTokenResponse(
                "jwt", "Bearer", 600, UUID.randomUUID(), "SP-DRV-1", "An", PortalType.GO, List.of()
        );
        when(authService.refresh("rt-ok", null)).thenReturn(new AuthService.LoginResult(tokenRes, "rt-next"));
        MockHttpServletRequest allowedReq = new MockHttpServletRequest();
        allowedReq.addHeader(HttpHeaders.ORIGIN, "http://localhost:3003/");
        MockHttpServletResponse allowedRes = new MockHttpServletResponse();
        assertThat(controller.refresh(new AuthDtos.RefreshRequest("rt-ok", null), allowedReq, allowedRes).getStatusCode().value())
                .isEqualTo(200);
    }

    @Test
    void walletTopupBlocksDirectBalanceCreditInProductionAndSmartPassQrHas256BitEntropy() {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        TenantAuthorizationService authz = mock(TenantAuthorizationService.class);
        ParkingOccupancyQueryPort occ = mock(ParkingOccupancyQueryPort.class);
        AuditService audit = mock(AuditService.class);
        SmartParkPrincipal goUser = new SmartParkPrincipal(
                UUID.randomUUID(), "SP-DRV-0001", PortalType.GO, UUID.randomUUID(),
                List.of(new SmartParkPrincipal.RoleGrant(RoleName.DRIVER, null))
        );
        when(authz.requireGoUser()).thenReturn(goUser);

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        GoCustomerService prodService = new GoCustomerService(
                jdbc, authz, occ, audit, FIXED_CLOCK, new SandboxSecurityProperties(true, false), prodEnv
        );

        assertThatThrownBy(() -> prodService.topupWallet(new TopupWalletRequest(100_000L, "VIETQR"), "key-1"))
                .isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.FORBIDDEN);

        SmartPassQrResponse qr1 = prodService.issueSmartPassQr();
        SmartPassQrResponse qr2 = prodService.issueSmartPassQr();
        assertThat(qr1.qrToken()).startsWith("SP-QR-").hasSizeGreaterThanOrEqualTo(48);
        assertThat(qr1.qrToken()).isNotEqualTo(qr2.qrToken());
    }

    @Test
    void controlStaticTwoFaIsBlockedInProductionProfile() {
        UserRepository userRepo = mock(UserRepository.class);
        UserRoleRepository roleRepo = mock(UserRoleRepository.class);
        AuthSessionRepository sessionRepo = mock(AuthSessionRepository.class);
        PasswordEncoder encoder = mock(PasswordEncoder.class);
        JwtService jwtService = mock(JwtService.class);
        AuditService audit = mock(AuditService.class);

        UUID adminId = UUID.randomUUID();
        UserEntity admin = new UserEntity(
                adminId, FIXED_CLOCK.instant(), "SP-ADM-1", "admin@example.invalid", String.format(java.util.Locale.ROOT, "%010d", 1),
                "Admin", FIXTURE_HASH, "ACTIVE", false, true, FIXTURE_STATIC_TOTP_HASH
        );
        when(userRepo.findGoByIdentifierForUpdate("admin@example.invalid")).thenReturn(Optional.of(admin));
        when(encoder.matches(FIXTURE_PASSWORD, FIXTURE_HASH)).thenReturn(true);
        when(roleRepo.findByUserIdAndStatus(adminId, "ACTIVE")).thenReturn(List.of(
                new UserRoleEntity(UUID.randomUUID(), FIXED_CLOCK.instant(), adminId, null, RoleName.SYS_ADMIN, "ACTIVE")
        ));

        MockEnvironment prodEnv = new MockEnvironment();
        prodEnv.setActiveProfiles("prod");
        AuthService prodAuthService = new AuthService(
                userRepo, roleRepo, sessionRepo, encoder, jwtService, audit, FIXED_CLOCK,
                new SandboxSecurityProperties(true, false), prodEnv
        );

        assertThatThrownBy(() -> prodAuthService.login(
                new AuthDtos.LoginRequest("admin@example.invalid", FIXTURE_PASSWORD, PortalType.CONTROL, String.format(java.util.Locale.ROOT,"%06d",42), "Web")
        )).isInstanceOf(ApiException.class)
                .extracting(e -> ((ApiException) e).errorCode())
                .isEqualTo(ErrorCode.TWO_FA_REQUIRED);
    }

    @Test
    void toggleMaintenanceSerializesBackslashesQuotesAndNewlinesSafelyWithObjectMapper() throws Exception {
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        TenantAuthorizationService authz = mock(TenantAuthorizationService.class);
        ParkingOccupancyQueryPort occ = mock(ParkingOccupancyQueryPort.class);
        AuditService audit = mock(AuditService.class);
        ObjectMapper mapper = new ObjectMapper();

        SmartParkPrincipal admin = new SmartParkPrincipal(
                UUID.randomUUID(), "SP-ADM-1", PortalType.CONTROL, UUID.randomUUID(),
                List.of(new SmartParkPrincipal.RoleGrant(RoleName.SYS_ADMIN, null))
        );
        when(authz.requireControlRole(any())).thenReturn(admin);
        when(jdbc.queryForList(anyString())).thenReturn(List.of());

        ControlOperationsService service = new ControlOperationsService(jdbc, authz, occ, audit, mapper, FIXED_CLOCK);
        String trickyReason = "Bảo trì đường dẫn C:\\temp\\\"test\"\nDòng 2\\";
        service.toggleMaintenance(new ToggleMaintenanceRequest(true, trickyReason));

        ArgumentCaptor<Object> jsonCaptor = ArgumentCaptor.forClass(Object.class);
        verify(jdbc).update(anyString(), any(), jsonCaptor.capture(), any(), any());
        JsonNode parsed = mapper.readTree((String) jsonCaptor.getValue());
        assertThat(parsed.get("enabled").asBoolean()).isTrue();
        assertThat(parsed.get("reason").asText()).isEqualTo(trickyReason);
    }
}
