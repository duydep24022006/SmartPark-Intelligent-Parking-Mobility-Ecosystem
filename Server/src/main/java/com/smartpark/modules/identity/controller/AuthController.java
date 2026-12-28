package com.smartpark.modules.identity.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.config.CorsProperties;
import com.smartpark.config.JwtProperties;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.service.AuthService;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/**
 * Core authentication endpoints (SRS V.6, FR-M1-03..06, BE-03).
 */
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthService authService;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final JwtProperties jwtProperties;
    private final CorsProperties corsProperties;

    public AuthController(AuthService authService,
                          TenantAuthorizationService tenantAuthorizationService,
                          JwtProperties jwtProperties) {
        this(authService, tenantAuthorizationService, jwtProperties, new CorsProperties(List.of()));
    }

    @Autowired
    public AuthController(AuthService authService,
                          TenantAuthorizationService tenantAuthorizationService,
                          JwtProperties jwtProperties,
                          CorsProperties corsProperties) {
        this.authService = authService;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.jwtProperties = jwtProperties;
        this.corsProperties = corsProperties != null ? corsProperties : new CorsProperties(List.of());
    }

    @PostMapping("/login")
    public ResponseEntity<AuthDtos.AuthTokenResponse> login(@Valid @RequestBody AuthDtos.LoginRequest request,
                                                            HttpServletResponse response) {
        AuthService.LoginResult result = authService.login(request);
        setRefreshCookie(response, result.rawRefreshToken(), Duration.ofSeconds(jwtProperties.refreshTtlSeconds()));
        return ResponseEntity.ok(result.response());
    }

    @PostMapping("/refresh")
    public ResponseEntity<AuthDtos.AuthTokenResponse> refresh(@Valid @RequestBody(required = false) AuthDtos.RefreshRequest body,
                                                              HttpServletRequest request,
                                                              HttpServletResponse response) {
        verifyRefreshCsrfOrigin(request);
        String refreshToken = extractRefreshCookie(request);
        if ((refreshToken == null || refreshToken.isBlank()) && body != null) {
            refreshToken = body.refreshToken();
        }
        String deviceLabel = body != null ? body.deviceLabel() : null;
        AuthService.LoginResult result = authService.refresh(refreshToken, deviceLabel);
        setRefreshCookie(response, result.rawRefreshToken(), Duration.ofSeconds(jwtProperties.refreshTtlSeconds()));
        return ResponseEntity.ok(result.response());
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String, String>> logout(HttpServletResponse response) {
        SmartParkPrincipal principal = tenantAuthorizationService.requirePrincipal();
        authService.logoutCurrent(principal);
        clearRefreshCookie(response);
        return ResponseEntity.ok(Map.of("status", "LOGGED_OUT"));
    }

    @PostMapping("/logout-all")
    public ResponseEntity<Map<String, String>> logoutAll(HttpServletResponse response) {
        SmartParkPrincipal principal = tenantAuthorizationService.requirePrincipal();
        authService.logoutAll(principal);
        clearRefreshCookie(response);
        return ResponseEntity.ok(Map.of("status", "LOGGED_OUT_ALL"));
    }

    @GetMapping("/me")
    public ResponseEntity<AuthDtos.AuthenticatedUserResponse> me() {
        SmartParkPrincipal principal = tenantAuthorizationService.requirePrincipal();
        return ResponseEntity.ok(authService.getProfile(principal));
    }

    private void verifyRefreshCsrfOrigin(HttpServletRequest request) {
        if (request == null) {
            return;
        }
        String origin = request.getHeader(HttpHeaders.ORIGIN);
        if (origin != null && !origin.isBlank()) {
            String normalizedOrigin = normalizeOrigin(origin);
            boolean allowed = corsProperties.allowedOrigins().stream()
                    .map(AuthController::normalizeOrigin)
                    .anyMatch(normalizedOrigin::equalsIgnoreCase);
            if (!allowed) {
                throw new ApiException(ErrorCode.FORBIDDEN, "Nguồn gửi yêu cầu (Origin) không hợp lệ cho thao tác làm mới phiên");
            }
            return;
        }
        String secFetchSite = request.getHeader("Sec-Fetch-Site");
        if ("cross-site".equalsIgnoreCase(secFetchSite)) {
            throw new ApiException(ErrorCode.FORBIDDEN, "Yêu cầu cross-site bị từ chối đối với thao tác làm mới phiên");
        }
    }

    private static String normalizeOrigin(String origin) {
        String trimmed = origin.trim();
        return trimmed.endsWith("/") ? trimmed.substring(0, trimmed.length() - 1) : trimmed;
    }

    private void setRefreshCookie(HttpServletResponse response, String rawRefreshToken, Duration maxAge) {
        ResponseCookie cookie = ResponseCookie.from(jwtProperties.refreshCookieName(), rawRefreshToken)
                .httpOnly(true)
                .secure(jwtProperties.refreshCookieSecure())
                .sameSite("Lax")
                .path("/api/v1/auth")
                .maxAge(maxAge)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private void clearRefreshCookie(HttpServletResponse response) {
        ResponseCookie cookie = ResponseCookie.from(jwtProperties.refreshCookieName(), "")
                .httpOnly(true)
                .secure(jwtProperties.refreshCookieSecure())
                .sameSite("Lax")
                .path("/api/v1/auth")
                .maxAge(Duration.ZERO)
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }

    private String extractRefreshCookie(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) {
            return null;
        }
        return Arrays.stream(cookies)
                .filter(c -> jwtProperties.refreshCookieName().equals(c.getName()))
                .map(Cookie::getValue)
                .findFirst()
                .orElse(null);
    }
}
