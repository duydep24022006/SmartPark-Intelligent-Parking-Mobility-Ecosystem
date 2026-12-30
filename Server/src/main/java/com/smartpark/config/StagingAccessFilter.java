package com.smartpark.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * An additional perimeter for isolated staging only, before application security.
 * It does not authenticate application users or change their permissions.
 */
@Component
@Profile("staging")
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public final class StagingAccessFilter extends OncePerRequestFilter {
    static final String HEADER = "X-SmartPark-Staging-Key";
    private final byte[] expectedKey;

    public StagingAccessFilter(Environment environment) {
        if (!environment.acceptsProfiles(Profiles.of("prod & !dev & !test"))) {
            throw new IllegalStateException("Staging requires prod without dev or test profiles");
        }
        String key = environment.getProperty("SMARTPARK_STAGING_ACCESS_TOKEN");
        if (key == null || !key.matches("[a-f0-9]{64}")) {
            throw new IllegalStateException("Staging access token is missing or invalid");
        }
        expectedKey = key.getBytes(StandardCharsets.US_ASCII);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain chain) throws ServletException, IOException {
        // Render health-check needs only the anonymous, exact health endpoint.
        if ("GET".equals(request.getMethod()) && "/actuator/health".equals(request.getRequestURI())
                && request.getHeader("Authorization") == null && request.getHeader("Cookie") == null) {
            chain.doFilter(request, response);
            return;
        }
        var headers = request.getHeaders(HEADER);
        String supplied = headers.hasMoreElements() ? headers.nextElement() : null;
        if (supplied != null && !headers.hasMoreElements() && supplied.matches("[a-f0-9]{64}")
                && MessageDigest.isEqual(expectedKey, supplied.getBytes(StandardCharsets.US_ASCII))) {
            chain.doFilter(request, response);
            return;
        }
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setHeader("Cache-Control", "no-store");
    }
}
