package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Component
final class ResendEmailOtpSender implements EmailOtpSender {
    private static final URI ENDPOINT = URI.create("https://api.resend.com/emails");
    private static final Duration TIMEOUT = Duration.ofSeconds(8);
    private final boolean enabled;
    private final String apiKey;
    private final String from;
    private final ObjectMapper mapper;
    private final HttpClient client;
    private final URI endpoint;

    @Autowired
    ResendEmailOtpSender(
            @Value("${SMARTPARK_EMAIL_OTP_ENABLED:false}") boolean enabled,
            @Value("${SMARTPARK_RESEND_API_KEY:}") String apiKey,
            @Value("${SMARTPARK_EMAIL_OTP_FROM:}") String from,
            ObjectMapper mapper) {
        this(enabled, apiKey, from, mapper, HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(3))
                .followRedirects(HttpClient.Redirect.NEVER).build(), ENDPOINT);
    }

    // Non-public injection seam for isolated loopback transport tests only.
    ResendEmailOtpSender(boolean enabled, String apiKey, String from,
                         ObjectMapper mapper, HttpClient client, URI endpoint) {
        this.enabled = enabled;
        this.apiKey = apiKey;
        this.from = from;
        this.mapper = mapper;
        this.client = client;
        if (!ENDPOINT.equals(endpoint) && !("http".equals(endpoint.getScheme()) &&
                "127.0.0.1".equals(endpoint.getHost()) && endpoint.getPort() > 0 &&
                "/emails".equals(endpoint.getPath()) && endpoint.getUserInfo() == null &&
                endpoint.getQuery() == null && endpoint.getFragment() == null)) {
            throw new IllegalArgumentException("Email OTP transport endpoint not approved");
        }
        if (client.followRedirects() != HttpClient.Redirect.NEVER) {
            throw new IllegalArgumentException("Email OTP transport redirects are disabled");
        }
        this.endpoint = endpoint;
        if (enabled && (apiKey == null || apiKey.isBlank() || apiKey.chars().anyMatch(Character::isWhitespace)
                || from == null || from.isBlank() || from.contains("\r") || from.contains("\n"))) {
            throw new IllegalStateException("Email OTP provider configuration incomplete");
        }
    }

    @Override
    public boolean send(UUID challengeId, String normalizedEmail, String code) {
        if (!enabled) return false;
        try {
            String body = mapper.writeValueAsString(Map.of(
                    "from", from,
                    "to", List.of(normalizedEmail),
                    "subject", "Mã xác thực SmartPark",
                    "text", "Mã xác thực SmartPark của bạn: " + code +
                            ". Mã có hiệu lực trong 5 phút. Không chia sẻ mã này. Nếu bạn không yêu cầu, hãy bỏ qua email."
            ));
            HttpRequest request = HttpRequest.newBuilder(endpoint)
                    .timeout(TIMEOUT)
                    .header("Authorization", "Bearer " + apiKey)
                    .header("Content-Type", "application/json")
                    .header("Idempotency-Key", "smartpark-email-otp-" + challengeId)
                    .POST(HttpRequest.BodyPublishers.ofString(body))
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) return false;
            var id = mapper.readTree(response.body()).path("id");
            return id.isTextual() && !id.asText().isBlank();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (Exception e) {
            // Never log/return provider request, response, email, code, key or exception detail.
            return false;
        }
    }
}