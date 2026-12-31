package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.config.CorsProperties;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

/** Explicit cutover; never silently downgrade if email delivery is unavailable. */
@Component
public final class GoStrictEmailOtpPolicy {
    private final boolean required;
    private final Set<String> origins;

    public GoStrictEmailOtpPolicy(
            @Value("${SMARTPARK_GO_EMAIL_OTP_LOGIN_REQUIRED:false}") boolean required,
            @Value("${SMARTPARK_EMAIL_OTP_ENABLED:false}") boolean emailEnabled,
            @Value("${SMARTPARK_GO_OTP_ALLOWED_ORIGINS:}") String configured,
            CorsProperties cors, Environment environment) {
        this.required=required;
        this.origins=Arrays.stream(configured.split(",")).map(String::trim)
                .filter(s->!s.isEmpty()).collect(Collectors.toUnmodifiableSet());
        if(required && (!emailEnabled || origins.isEmpty())) throw new IllegalArgumentException("Strict Go email OTP requires email and exact Go origins");
        if(required) for(String origin:origins) {
            URI uri=URI.create(origin);
            boolean loopback=Set.of("localhost","127.0.0.1","[::1]").contains(uri.getHost()==null?"":uri.getHost());
            boolean testDev=Arrays.stream(environment.getActiveProfiles()).anyMatch(p->p.equals("test")||p.equals("dev"))
                    && Arrays.stream(environment.getActiveProfiles()).noneMatch(p->p.equals("prod")||p.equals("production")||p.equals("staging"));
            if(uri.getHost()==null || uri.getUserInfo()!=null || uri.getQuery()!=null || uri.getFragment()!=null ||
                    !uri.getPath().isEmpty() || origin.contains("*") ||
                    !("https".equals(uri.getScheme()) || ("http".equals(uri.getScheme()) && loopback && testDev)) ||
                    !cors.allowedOrigins().contains(origin)) throw new IllegalArgumentException("Invalid strict Go OTP origin");
        }
    }
    public boolean required(){return required;}
    public void verifyOrigin(HttpServletRequest request) {
        if(!required) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
        String origin=request.getHeader("Origin"), site=request.getHeader("Sec-Fetch-Site");
        if(origin==null || !origins.contains(origin) || (site!=null && !"same-origin".equalsIgnoreCase(site)))
            throw new ApiException(ErrorCode.FORBIDDEN);
    }
}
