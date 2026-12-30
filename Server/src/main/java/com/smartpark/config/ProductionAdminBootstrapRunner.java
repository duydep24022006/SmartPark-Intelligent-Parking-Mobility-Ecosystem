package com.smartpark.config;

import com.smartpark.common.security.TotpService;
import com.smartpark.modules.audit.service.AuditService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * One-shot, fail-closed production SYS_ADMIN bootstrap runner.
 * Disabled by default ({@code smartpark.bootstrap.admin.enabled=false}).
 * Requires all operator-supplied secrets via environment variables, never uses default credentials,
 * enforces strong password + valid Base32 RFC 6238 TOTP secret, and automatically no-ops once any
 * active SYS_ADMIN exists. Operators MUST disable and remove SMARTPARK_BOOTSTRAP_ADMIN_* vars
 * immediately after initial bootstrap succeeds.
 */
@Component
@Profile("prod")
@ConditionalOnProperty(prefix = "smartpark.bootstrap.admin", name = "enabled", havingValue = "true")
public class ProductionAdminBootstrapRunner implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(ProductionAdminBootstrapRunner.class);

    public static final String ENV_EMAIL = "SMARTPARK_BOOTSTRAP_ADMIN_EMAIL";
    public static final String ENV_PHONE = "SMARTPARK_BOOTSTRAP_ADMIN_PHONE";
    public static final String ENV_FULL_NAME = "SMARTPARK_BOOTSTRAP_ADMIN_FULL_NAME";
    public static final String ENV_PASSWORD = "SMARTPARK_BOOTSTRAP_ADMIN_PASSWORD";
    public static final String ENV_TOTP_SECRET = "SMARTPARK_BOOTSTRAP_ADMIN_TOTP_SECRET_BASE32";

    private static final int MIN_PASSWORD_LENGTH = 12;

    private final JdbcTemplate jdbcTemplate;
    private final PasswordEncoder passwordEncoder;
    private final TotpService totpService;
    private final AuditService auditService;
    private final Environment environment;
    private final Clock clock;

    public ProductionAdminBootstrapRunner(JdbcTemplate jdbcTemplate,
                                          PasswordEncoder passwordEncoder,
                                          TotpService totpService,
                                          AuditService auditService,
                                          Environment environment,
                                          Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.passwordEncoder = passwordEncoder;
        this.totpService = totpService;
        this.auditService = auditService;
        this.environment = environment;
        this.clock = clock;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        Long activeAdminCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM user_roles WHERE role = 'SYS_ADMIN' AND status = 'ACTIVE'",
                Long.class
        );
        if (activeAdminCount != null && activeAdminCount > 0) {
            log.info("Skipping production SYS_ADMIN bootstrap because an active SYS_ADMIN already exists.");
            return;
        }

        String email = requireTrimmed(ENV_EMAIL).toLowerCase(Locale.ROOT);
        String phone = requireTrimmed(ENV_PHONE);
        String fullName = requireTrimmed(ENV_FULL_NAME);
        String password = requireRaw(ENV_PASSWORD);
        String totpSecretBase32 = requireTrimmed(ENV_TOTP_SECRET);

        validateEmail(email);
        validatePhone(phone);
        validateFullName(fullName);
        validatePasswordStrength(password);

        String encryptedTotpSecret = totpService.encryptSecret(totpSecretBase32);
        String passwordHash = passwordEncoder.encode(password);

        UUID userId = UUID.randomUUID();
        UUID roleId = UUID.randomUUID();
        Instant now = clock.instant();
        String smartId = "SP-ADM-" + userId.toString().substring(0, 6).toUpperCase(Locale.ROOT);

        jdbcTemplate.update("""
                INSERT INTO users (
                    id, created_at, email, phone, smart_id, full_name, password_hash,
                    status, phone_verified, two_fa_enabled, two_fa_secret_hash, must_change_password
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', TRUE, TRUE, ?, TRUE)
                """,
                userId, Timestamp.from(now), email, phone, smartId, fullName, passwordHash, encryptedTotpSecret);

        jdbcTemplate.update("""
                INSERT INTO user_roles (id, created_at, user_id, lot_id, role, status)
                VALUES (?, ?, ?, NULL, 'SYS_ADMIN', 'ACTIVE')
                """,
                roleId, Timestamp.from(now), userId);

        auditService.record(
                userId,
                null,
                "SYSTEM_ADMIN_BOOTSTRAPPED",
                "USER",
                userId,
                null,
                Map.of("smartId", smartId, "role", "SYS_ADMIN", "twoFaMode", "RFC6238_TOTP"),
                "One-shot production SYS_ADMIN bootstrap completed"
        );

        log.info("Bootstrapped initial production SYS_ADMIN userId={} smartId={}. Remove SMARTPARK_BOOTSTRAP_ADMIN_* variables and set SMARTPARK_BOOTSTRAP_ADMIN_ENABLED=false immediately.",
                userId, smartId);
    }

    private String requireTrimmed(String key) {
        String value = environment.getProperty(key);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing required production bootstrap environment variable: " + key);
        }
        return value.trim();
    }

    private String requireRaw(String key) {
        String value = environment.getProperty(key);
        if (value == null || value.isBlank()) {
            throw new IllegalStateException("Missing required production bootstrap environment variable: " + key);
        }
        return value;
    }

    private static void validateEmail(String email) {
        if (email.length() > 254 || !email.contains("@") || email.startsWith("@") || email.endsWith("@")) {
            throw new IllegalStateException("Invalid " + ENV_EMAIL + " format");
        }
    }

    private static void validatePhone(String phone) {
        if (phone.length() < 8 || phone.length() > 20) {
            throw new IllegalStateException(ENV_PHONE + " must be between 8 and 20 characters");
        }
    }

    private static void validateFullName(String fullName) {
        if (fullName.length() < 2 || fullName.length() > 150) {
            throw new IllegalStateException(ENV_FULL_NAME + " must be between 2 and 150 characters");
        }
    }

    private static void validatePasswordStrength(String password) {
        if (password.length() < MIN_PASSWORD_LENGTH || password.length() > 128) {
            throw new IllegalStateException(ENV_PASSWORD + " must be between 12 and 128 characters");
        }
        String lower = password.toLowerCase(Locale.ROOT);
        if (lower.contains("smartpark") || lower.contains("password") || lower.contains("admin123")) {
            throw new IllegalStateException(ENV_PASSWORD + " must not use weak or default sample phrases");
        }
        boolean hasUpper = false;
        boolean hasLower = false;
        boolean hasDigit = false;
        boolean hasSpecial = false;
        for (int i = 0; i < password.length(); i++) {
            char c = password.charAt(i);
            if (Character.isUpperCase(c)) hasUpper = true;
            else if (Character.isLowerCase(c)) hasLower = true;
            else if (Character.isDigit(c)) hasDigit = true;
            else hasSpecial = true;
        }
        if (!hasUpper || !hasLower || !hasDigit || !hasSpecial) {
            throw new IllegalStateException(
                    ENV_PASSWORD + " must contain uppercase, lowercase, digit, and special characters"
            );
        }
    }
}
