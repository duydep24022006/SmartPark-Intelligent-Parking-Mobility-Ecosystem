package com.smartpark.modules.identity.controller;

import com.smartpark.common.domain.PortalType;
import com.smartpark.config.JwtProperties;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.dto.GoEmailOtpDtos;
import com.smartpark.modules.identity.dto.StagingPrivilegedEmailOtpDtos;
import com.smartpark.modules.identity.service.StagingPrivilegedEmailOtpPolicy;
import com.smartpark.modules.identity.service.StagingPrivilegedEmailOtpService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Duration;
import java.util.Locale;

@RestController
@RequestMapping("/api/v1/auth/{portal:control|partner}/email-otp")
public final class StagingPrivilegedEmailOtpController {
    private final StagingPrivilegedEmailOtpPolicy policy;
    private final StagingPrivilegedEmailOtpService service;
    private final JwtProperties jwt;
    public StagingPrivilegedEmailOtpController(StagingPrivilegedEmailOtpPolicy policy,
            StagingPrivilegedEmailOtpService service,JwtProperties jwt){
        this.policy=policy;this.service=service;this.jwt=jwt;
    }

    @PostMapping("/request")
    public ResponseEntity<GoEmailOtpDtos.Accepted> request(@PathVariable String portal,
            @Valid @RequestBody StagingPrivilegedEmailOtpDtos.Request input,HttpServletRequest request) {
        PortalType target=portal(portal,request);
        return ResponseEntity.accepted().cacheControl(CacheControl.noStore()).body(service.request(target,input,request.getRemoteAddr()));
    }

    @PostMapping("/login")
    public ResponseEntity<AuthDtos.AuthTokenResponse> login(@PathVariable String portal,
            @Valid @RequestBody StagingPrivilegedEmailOtpDtos.Login input,HttpServletRequest request) {
        PortalType target=portal(portal,request);
        var result=service.login(target,input,request.getRemoteAddr());
        var cookie=ResponseCookie.from(jwt.refreshCookieName(),result.rawRefreshToken())
                .httpOnly(true).secure(jwt.refreshCookieSecure()).sameSite("Lax")
                .path("/api/v1/auth").maxAge(Duration.ofSeconds(jwt.refreshTtlSeconds())).build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header(HttpHeaders.SET_COOKIE,cookie.toString()).body(result.response());
    }

    private PortalType portal(String portal,HttpServletRequest request){
        PortalType result=PortalType.valueOf(portal.toUpperCase(Locale.ROOT));
        policy.verifyOrigin(result,request.getHeader(HttpHeaders.ORIGIN),request.getHeader("Sec-Fetch-Site"));
        return result;
    }
}
