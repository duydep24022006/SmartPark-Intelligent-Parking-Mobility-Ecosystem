package com.smartpark.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.core.env.Environment;

import java.util.Arrays;

/**
 * Controls dev/test sandbox behaviors that must ALWAYS be disabled in production:
 * - Direct wallet top-up simulation without payment gateway webhook signature
 * - Static dev 2FA verification (before RFC 6238 dynamic TOTP enrollment)
 * - Public OpenAPI / Swagger UI exposure
 */
@ConfigurationProperties(prefix = "smartpark.security.sandbox")
public record SandboxSecurityProperties(
        boolean enabled,
        boolean swaggerEnabled
) {

    public boolean isSandboxAllowed(Environment env) {
        if (isProductionProfile(env)) {
            return false;
        }
        return enabled;
    }

    public boolean isSwaggerAllowed(Environment env) {
        if (isProductionProfile(env)) {
            return false;
        }
        return swaggerEnabled;
    }

    private static boolean isProductionProfile(Environment env) {
        if (env == null) {
            return false;
        }
        return Arrays.stream(env.getActiveProfiles())
                .anyMatch(p -> "prod".equalsIgnoreCase(p) || "production".equalsIgnoreCase(p));
    }
}
