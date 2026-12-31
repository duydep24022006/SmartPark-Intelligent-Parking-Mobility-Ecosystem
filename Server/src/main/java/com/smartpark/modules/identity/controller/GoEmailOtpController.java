package com.smartpark.modules.identity.controller;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.config.CorsProperties;
import com.smartpark.config.JwtProperties;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.dto.GoEmailOtpDtos;
import com.smartpark.modules.identity.service.GoEmailOtpAccountService;
import com.smartpark.modules.identity.service.GoStrictEmailOtpPolicy;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;

@RestController
public final class GoEmailOtpController {
    private final GoEmailOtpAccountService service;
    private final JwtProperties jwt;
    private final CorsProperties cors;
    private final GoStrictEmailOtpPolicy strict;

    public GoEmailOtpController(GoEmailOtpAccountService service, JwtProperties jwt, CorsProperties cors, GoStrictEmailOtpPolicy strict) {
        this.service=service; this.jwt=jwt; this.cors=cors; this.strict=strict;
    }

    @GetMapping("/api/v1/auth/go/email-otp/registration-policy")
    public ResponseEntity<GoEmailOtpDtos.Policy> policy() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.registrationPolicy());
    }

    @PostMapping("/api/v1/auth/go/email-otp/request")
    public ResponseEntity<GoEmailOtpDtos.Accepted> request(@Valid @RequestBody GoEmailOtpDtos.Request body,
                                                          HttpServletRequest request) {
        verifyOrigin(request);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(service.request(body,request.getRemoteAddr()));
    }

    @PostMapping("/api/v1/auth/go/email-otp/register")
    public ResponseEntity<GoEmailOtpDtos.Status> register(@Valid @RequestBody GoEmailOtpDtos.Register body,
                                                         HttpServletRequest request) {
        verifyOrigin(request);
        return ResponseEntity.status(201).cacheControl(CacheControl.noStore()).body(service.register(body,request.getRemoteAddr()));
    }

    @PostMapping("/api/v1/auth/go/email-otp/reset-password")
    public ResponseEntity<GoEmailOtpDtos.Status> reset(@Valid @RequestBody GoEmailOtpDtos.Reset body,
                                                      HttpServletRequest request) {
        verifyOrigin(request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.reset(body,request.getRemoteAddr()));
    }

    @PostMapping("/api/v1/auth/go/email-otp/login")
    public ResponseEntity<AuthDtos.AuthTokenResponse> login(@Valid @RequestBody GoEmailOtpDtos.Login body,
                                                            HttpServletRequest request) {
        verifyOrigin(request);
        var result=service.login(body,request.getRemoteAddr());
        var cookie=ResponseCookie.from(jwt.refreshCookieName(),result.rawRefreshToken())
                .httpOnly(true).secure(jwt.refreshCookieSecure()).sameSite("Lax")
                .path("/api/v1/auth").maxAge(Duration.ofSeconds(jwt.refreshTtlSeconds())).build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header(HttpHeaders.SET_COOKIE,cookie.toString())
                .body(result.response());
    }

    @PostMapping("/api/v1/auth/go/email-otp/password/request")
    public ResponseEntity<GoEmailOtpDtos.Accepted> requestPasswordLogin(@Valid @RequestBody GoEmailOtpDtos.PasswordLoginRequest body,HttpServletRequest request){
        strict.verifyOrigin(request);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(service.requestPasswordLogin(body,request.getRemoteAddr()));
    }

    @PostMapping("/api/v1/auth/go/email-otp/password/login")
    public ResponseEntity<AuthDtos.AuthTokenResponse> passwordLogin(@Valid @RequestBody GoEmailOtpDtos.PasswordLoginVerify body,HttpServletRequest request){
        strict.verifyOrigin(request);
        var result=service.loginWithPasswordOtp(body,request.getRemoteAddr());
        var cookie=ResponseCookie.from(jwt.refreshCookieName(),result.rawRefreshToken())
                .httpOnly(true).secure(jwt.refreshCookieSecure()).sameSite("Lax")
                .path("/api/v1/auth").maxAge(Duration.ofSeconds(jwt.refreshTtlSeconds())).build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).header(HttpHeaders.SET_COOKIE,cookie.toString()).body(result.response());
    }

    @GetMapping("/api/v1/me/email-otp/status")
    public ResponseEntity<GoEmailOtpDtos.EnrollmentStatus> enrollmentStatus() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.enrollmentStatus());
    }

    @PostMapping("/api/v1/me/email-otp/enroll/request")
    public ResponseEntity<GoEmailOtpDtos.Accepted> enrollRequest(@Valid @RequestBody GoEmailOtpDtos.EnrollmentRequest body,
                                                               HttpServletRequest request) {
        verifyOrigin(request);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(service.enrollmentRequest(body,request.getRemoteAddr()));
    }

    @PostMapping("/api/v1/me/email-otp/enroll/complete")
    public ResponseEntity<GoEmailOtpDtos.Status> enrollComplete(@Valid @RequestBody GoEmailOtpDtos.EnrollmentComplete body,
                                                               HttpServletRequest request) {
        verifyOrigin(request);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.enrollmentComplete(body,request.getRemoteAddr()));
    }

    private void verifyOrigin(HttpServletRequest request) {
        // These mutation endpoints are GO web/BFF-only. Reject contradictory browser
        // metadata before considering Origin. No wildcard, sibling origin or no-Origin bypass.
        String fetchSite=request.getHeader("Sec-Fetch-Site");
        if (fetchSite!=null && !"same-origin".equalsIgnoreCase(fetchSite)) {
            throw new ApiException(ErrorCode.FORBIDDEN);
        }
        String origin=request.getHeader(HttpHeaders.ORIGIN);
        if (origin==null || origin.isBlank()) {
            if (service.isEnabled()) throw new ApiException(ErrorCode.FORBIDDEN);
            return; // preserve explicit unavailable response for a disabled feature
        }
        try {
            java.net.URI parsed=java.net.URI.create(origin);
            if (!("http".equals(parsed.getScheme()) || "https".equals(parsed.getScheme())) ||
                    parsed.getHost()==null || parsed.getUserInfo()!=null ||
                    (parsed.getPath()!=null && !parsed.getPath().isEmpty()) ||
                    parsed.getQuery()!=null || parsed.getFragment()!=null ||
                    !cors.allowedOrigins().contains(origin)) throw new ApiException(ErrorCode.FORBIDDEN);
        } catch (IllegalArgumentException e) { throw new ApiException(ErrorCode.FORBIDDEN); }
    }
}