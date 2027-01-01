package com.smartpark.modules.identity.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.HexFormat;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Internal email challenge foundation; does not create users, authenticate, reset passwords,
 * issue tokens or expose an endpoint. Future purpose-specific callers must authorize the
 * subject and enforce request/IP limits and non-enumerating responses before invoking it.
 */
@Service
public final class EmailOtpService {
    public enum Purpose {
        REGISTRATION, PASSWORD_RESET, LOGIN, ENROLLMENT, CONTROL_LOGIN, PARTNER_LOGIN, GO_PASSWORD_LOGIN;
        String stored() { return "EMAIL_" + name(); }
    }
    public enum IssueStatus { ACCEPTED, RATE_LIMITED, UNAVAILABLE }
    public record IssueResult(IssueStatus status, UUID challengeId) {}
    public enum Verification { VERIFIED, INVALID, UNAVAILABLE }

    private static final Duration TTL = Duration.ofMinutes(5);
    private static final Duration COOLDOWN = Duration.ofSeconds(60);
    private static final Duration RATE_WINDOW = Duration.ofHours(1);
    private static final int MAX_ISSUES = 5;
    private static final int GLOBAL_MAX_ISSUES = 100;
    private static final int MAX_ATTEMPTS = 5;
    private static final Pattern EMAIL = Pattern.compile(
            "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$");
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final EmailOtpSender sender;
    private final boolean enabled;
    private final byte[] hashKey;
    private final SecureRandom random = new SecureRandom();

    EmailOtpService(JdbcTemplate jdbc, PlatformTransactionManager manager, Clock clock,
                    EmailOtpSender sender,
                    @Value("${SMARTPARK_EMAIL_OTP_ENABLED:false}") boolean enabled,
                    @Value("${SMARTPARK_EMAIL_OTP_HASH_KEY:}") String hashKeyHex) {
        this.jdbc = jdbc;
        this.tx = new TransactionTemplate(manager);
        this.tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.clock = clock;
        this.sender = sender;
        this.enabled = enabled;
        if (enabled && (hashKeyHex == null || !hashKeyHex.matches("[0-9a-fA-F]{64}"))) {
            throw new IllegalStateException("Email OTP requires an independent 256-bit hash key");
        }
        this.hashKey = enabled ? HexFormat.of().parseHex(hashKeyHex) : new byte[0];
    }

    /**
     * The provider call is outside any transaction. Rate limiting includes failed sends.
     * A code is never usable before provider acceptance; ambiguous failure is fail-closed.
     */
    public IssueResult issue(String email, Purpose purpose, UUID userId) {
        return issue(UUID.randomUUID(), email, purpose, userId, "");
    }

    IssueResult issue(UUID id, String email, Purpose purpose, UUID userId) {
        return issue(id,email,purpose,userId,"");
    }

    // Purpose-specific context may bind an approved policy revision without storing it in plaintext.
    IssueResult issue(UUID id, String email, Purpose purpose, UUID userId, String context) {
        if (!enabled) return new IssueResult(IssueStatus.UNAVAILABLE, null);
        if (TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Email OTP issue must be called outside a transaction");
        }
        String destination = normalizedEmail(email);
        validateSubject(purpose, userId);
        if (id == null) throw new IllegalArgumentException("Missing challenge ID");
        String code = String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000));
        String hash = hash(id, destination, purpose, userId, context, code);
        boolean reserved = Boolean.TRUE.equals(tx.execute(status -> {
            lockGlobal();
            lockDestination(destination);
            Instant now = nowAtDatabasePrecision();
            Integer recent = jdbc.queryForObject("""
                    SELECT count(*) FROM otp_codes WHERE destination = ?
                    AND left(purpose, 6) = 'EMAIL_' AND created_at > ?
                    """, Integer.class, destination, Timestamp.from(now.minus(COOLDOWN)));
            Integer hourly = jdbc.queryForObject("""
                    SELECT count(*) FROM otp_codes WHERE destination = ?
                    AND left(purpose, 6) = 'EMAIL_' AND created_at > ?
                    """, Integer.class, destination, Timestamp.from(now.minus(RATE_WINDOW)));
            Integer global = jdbc.queryForObject("""
                    SELECT count(*) FROM otp_codes WHERE left(purpose, 6) = 'EMAIL_' AND created_at > ?
                    """, Integer.class, Timestamp.from(now.minus(RATE_WINDOW)));
            if (recent == null || hourly == null || global == null || recent > 0 ||
                    hourly >= MAX_ISSUES || global >= GLOBAL_MAX_ISSUES) return false;
            // Retire earlier challenges for the same purpose before reserving the next one.
            jdbc.update("""
                    UPDATE otp_codes SET used_at = ? WHERE destination = ? AND purpose = ?
                    AND used_at IS NULL
                    """, Timestamp.from(now), destination, purpose.stored());
            // used_at is intentionally set while sending; no verification can consume this row.
            jdbc.update("""
                    INSERT INTO otp_codes(id, created_at, user_id, destination, purpose, code_hash, expires_at, used_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """, id, Timestamp.from(now), userId, destination, purpose.stored(), hash,
                    Timestamp.from(now.plus(TTL)), Timestamp.from(now));
            return true;
        }));
        if (!reserved) return new IssueResult(IssueStatus.RATE_LIMITED, null);
        boolean accepted;
        try { accepted = sender.send(id, destination, code); }
        catch (RuntimeException ignored) { accepted = false; }
        if (!accepted) return new IssueResult(IssueStatus.UNAVAILABLE, null);
        boolean activated = Boolean.TRUE.equals(tx.execute(status -> {
            lockDestination(destination);
            return jdbc.update("""
                    UPDATE otp_codes AS c SET used_at = NULL
                    WHERE c.id = ? AND c.used_at = c.created_at AND c.expires_at > ?
                    AND NOT EXISTS (SELECT 1 FROM otp_codes n WHERE n.destination = c.destination
                        AND n.purpose = c.purpose AND n.created_at > c.created_at)
                    """, id, Timestamp.from(nowAtDatabasePrecision())) == 1;
        }));
        return activated ? new IssueResult(IssueStatus.ACCEPTED, id) : new IssueResult(IssueStatus.UNAVAILABLE, null);
    }

    /**
     * Consumes exactly once. Attempt counters and consumption commit independently even
     * when the caller subsequently rejects a business request. Never creates an auth session.
     */
    public Verification consume(UUID challengeId, String email, Purpose purpose, UUID userId, String code) {
        if (!enabled) return Verification.UNAVAILABLE;
        return consumeAndApply(challengeId, email, purpose, userId, code, () -> Verification.VERIFIED)
                .orElse(Verification.INVALID);
    }

    // Package-local: on success the protected operation commits in the exact transaction
    // that consumes the challenge. Wrong attempts return normally so their count persists.
    <T> java.util.Optional<T> consumeAndApply(UUID challengeId, String email, Purpose purpose,
                                            UUID userId, String code, java.util.function.Supplier<T> action) {
        return consumeAndApply(challengeId,email,purpose,userId,code,"",action);
    }

    <T> java.util.Optional<T> consumeAndApply(UUID challengeId, String email, Purpose purpose,
                                            UUID userId, String code, String context, java.util.function.Supplier<T> action) {
        return consumeAndApply(challengeId,email,purpose,userId,code,context,action,()->{});
    }

    // Privileged staging login may account for a wrong code under the same challenge
    // transaction; existing Go callers retain their original behavior.
    <T> java.util.Optional<T> consumeAndApply(UUID challengeId,String email,Purpose purpose,UUID userId,
                                            String code,String context,java.util.function.Supplier<T> action,
                                            Runnable onWrongCode) {
        if (!enabled || challengeId == null) return java.util.Optional.empty();
        String destination = normalizedEmail(email);
        validateSubject(purpose, userId);
        return tx.execute(status -> {
            lockDestination(destination);
            var rows = jdbc.query("""
                    SELECT code_hash, expires_at, used_at, attempts FROM otp_codes
                    WHERE id = ? AND destination = ? AND purpose = ?
                    AND user_id IS NOT DISTINCT FROM ? FOR UPDATE
                    """, (rs, rowNum) -> new Challenge(rs.getString("code_hash"),
                    rs.getTimestamp("expires_at").toInstant(), rs.getTimestamp("used_at") != null,
                    rs.getInt("attempts")), challengeId, destination, purpose.stored(), userId);
            if (rows.isEmpty()) return java.util.Optional.empty();
            Challenge row = rows.getFirst();
            Instant now = nowAtDatabasePrecision();
            if (row.used() || !now.isBefore(row.expires()) || row.attempts() >= MAX_ATTEMPTS) {
                return java.util.Optional.empty();
            }
            boolean matches = code != null && code.matches("[0-9]{6}") &&
                    MessageDigest.isEqual(row.hash().getBytes(StandardCharsets.US_ASCII),
                            hash(challengeId, destination, purpose, userId, context, code).getBytes(StandardCharsets.US_ASCII));
            if (matches) {
                jdbc.update("UPDATE otp_codes SET used_at = ? WHERE id = ?", Timestamp.from(now), challengeId);
                return java.util.Optional.of(action.get());
            }
            jdbc.update("""
                    UPDATE otp_codes SET attempts = attempts + 1,
                    used_at = CASE WHEN attempts + 1 >= ? THEN ? ELSE used_at END WHERE id = ?
                    """, MAX_ATTEMPTS, Timestamp.from(now), challengeId);
            onWrongCode.run();
            return java.util.Optional.empty();
        });
    }

    // JDBC/PostgreSQL stores timestamps at microsecond precision. Floor before persistence
    // and comparison so a rounded-up expiry can never extend the five-minute TTL.
    private Instant nowAtDatabasePrecision() {
        return clock.instant().truncatedTo(ChronoUnit.MICROS);
    }

    boolean isEnabled() { return enabled; }
    private record Challenge(String hash, Instant expires, boolean used, int attempts) {}

    private void lockGlobal() {
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", Object.class,
                "smartpark-email-otp-global");
    }

    private void lockDestination(String destination) {
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))", Object.class,
                "smartpark-email-otp:" + destination);
    }

    private static void validateSubject(Purpose purpose, UUID userId) {
        if (purpose == null || (purpose == Purpose.REGISTRATION ? userId != null : userId == null)) {
            throw new IllegalArgumentException("Invalid email OTP purpose or subject");
        }
    }

    static String normalizedEmail(String email) {
        if (email == null) throw new IllegalArgumentException("Invalid email");
        String normalized = email.trim().toLowerCase(Locale.ROOT);
        int at = normalized.indexOf('@');
        if (normalized.length() > 254 || at < 1 || at > 64 || normalized.startsWith(".")
                || normalized.substring(0, at).endsWith(".") || normalized.contains("..")
                || !EMAIL.matcher(normalized).matches()) throw new IllegalArgumentException("Invalid email");
        return normalized;
    }

    private String hash(UUID challengeId, String destination, Purpose purpose, UUID userId, String context, String code) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(hashKey, "HmacSHA256"));
            String input = challengeId + "\n" + destination + "\n" + purpose.stored() + "\n" + userId + "\n" + context + "\n" + code;
            return HexFormat.of().formatHex(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Email OTP hash unavailable");
        }
    }
}