package com.smartpark.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

@ConfigurationProperties(prefix = "smartpark.security.cors")
public record CorsProperties(List<String> allowedOrigins) {
    public CorsProperties {
        if (allowedOrigins == null) {
            allowedOrigins = List.of();
        } else {
            allowedOrigins = allowedOrigins.stream()
                    .filter(origin -> origin != null && !origin.isBlank())
                    .map(String::trim)
                    .map(CorsProperties::validateAndNormalizeOrigin)
                    .toList();
        }
    }

    private static String validateAndNormalizeOrigin(String origin) {
        if ("*".equals(origin) || origin.contains("*")) {
            throw new IllegalArgumentException(
                    "CORS allowed-origins must not contain wildcard '*' when allowCredentials is enabled"
            );
        }
        String normalized = origin.endsWith("/") ? origin.substring(0, origin.length() - 1) : origin;
        if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
            throw new IllegalArgumentException(
                    "CORS allowed-origins entries must start with http:// or https://: " + origin
            );
        }
        return normalized;
    }
}
