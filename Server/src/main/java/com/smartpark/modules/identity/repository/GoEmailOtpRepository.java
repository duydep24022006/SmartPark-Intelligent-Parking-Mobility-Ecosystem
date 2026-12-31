package com.smartpark.modules.identity.repository;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** SQL boundary for verified email binding and ordinary-driver eligibility. */
@Repository
public class GoEmailOtpRepository {
    private final JdbcTemplate jdbc;
    public GoEmailOtpRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public record Driver(UUID id, String email, String passwordHash) {}
    public record PolicyRow(UUID id, int version, String value) {}

    public List<PolicyRow> currentPolicy(Instant now, boolean lock) {
        String sql = """
                SELECT id, version, value::text AS policy_value FROM system_settings
                WHERE key = 'GO_REGISTRATION_PRIVACY_POLICY' AND effective_at <= ?
                ORDER BY version DESC LIMIT 1
                """ + (lock ? " FOR SHARE" : "");
        return jdbc.query(sql, (rs, n) -> new PolicyRow(rs.getObject("id", UUID.class),
                rs.getInt("version"), rs.getString("policy_value")), Timestamp.from(now));
    }

    public boolean emailExists(String normalizedEmail) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM users WHERE lower(email) = ?)", Boolean.class, normalizedEmail));
    }

    public Driver eligible(String email, Instant now, boolean lock) {
        String sql = """
                SELECT id, email, password_hash, status, two_fa_enabled, two_fa_secret_hash,
                    must_change_password, locked_until FROM users WHERE lower(email) = ?
                """ + (lock ? " FOR UPDATE" : "");
        var rows = jdbc.queryForList(sql, email);
        if (rows.size() != 1) return null; // fail closed on legacy case collisions
        var user = rows.getFirst();
        if (!"ACTIVE".equals(user.get("status")) || Boolean.TRUE.equals(user.get("two_fa_enabled"))
                || user.get("two_fa_secret_hash") != null || Boolean.TRUE.equals(user.get("must_change_password"))
                || (user.get("locked_until") != null && (!(user.get("locked_until") instanceof Timestamp t) || t.toInstant().isAfter(now)))) return null;
        UUID id = (UUID) user.get("id");
        var grants = jdbc.queryForList("SELECT role, status, lot_id FROM user_roles WHERE user_id = ?" +
                (lock ? " FOR UPDATE" : ""), id);
        if (grants.size() != 1 || !"DRIVER".equals(grants.getFirst().get("role"))
                || !"ACTIVE".equals(grants.getFirst().get("status")) || grants.getFirst().get("lot_id") != null) return null;
        return new Driver(id, email, (String) user.get("password_hash"));
    }

    public String emailForUser(UUID userId) {
        var rows = jdbc.queryForList("SELECT email FROM users WHERE id = ?", String.class, userId);
        return rows.size() == 1 ? rows.getFirst() : null;
    }

    public boolean isVerified(UUID userId, String email) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM otp_codes WHERE user_id = ? AND destination = ?
                    AND purpose = 'EMAIL_VERIFIED' AND used_at IS NOT NULL)
                """, Boolean.class, userId, email));
    }

    public void markVerified(UUID challengeId, UUID userId) {
        if (jdbc.update("""
                UPDATE otp_codes SET purpose = 'EMAIL_VERIFIED', user_id = ?
                WHERE id = ? AND purpose IN ('EMAIL_REGISTRATION','EMAIL_ENROLLMENT') AND used_at IS NOT NULL
                """, userId, challengeId) != 1) throw new IllegalStateException("Email verification binding failed");
    }

    public void lockRegistrationAccounts() {
        // Legacy email uniqueness is case-sensitive. Serialize this short create check
        // against other inserts; do not retain the lock while sending email.
        jdbc.execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE");
    }

    public boolean smartIdExists(String smartId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM users WHERE smart_id = ?)", Boolean.class, smartId));
    }

    public void register(UUID userId, String email, String fullName, String smartId,
                         String passwordHash, PolicyRow policy) {
        jdbc.update("""
                INSERT INTO users(id,email,phone,smart_id,full_name,password_hash,status,phone_verified,two_fa_enabled)
                VALUES(?,?,NULL,?,?,?,'ACTIVE',FALSE,FALSE)
                """, userId,email,smartId,fullName,passwordHash);
        jdbc.update("INSERT INTO user_roles(user_id,role,status) VALUES(?,'DRIVER','ACTIVE')", userId);
        jdbc.update("INSERT INTO wallets(user_id) VALUES(?)", userId);
        jdbc.update("INSERT INTO consents(user_id,policy_id,version) VALUES(?,?,?)", userId,policy.id(),policy.version());
    }

    /** Strict sessions only: exact live driver identity and verification, no role expansion. */
    public boolean strictDriverEligible(UUID userId,Instant now,boolean lock){
        String email=emailForUser(userId);
        if(email==null) return false;
        Driver driver=eligible(email.trim().toLowerCase(java.util.Locale.ROOT),now,lock);
        return driver!=null && driver.id().equals(userId) && isVerified(userId,driver.email());
    }

    public void failedPasswordLogin(UUID userId, Instant now) {
        jdbc.update("""
                UPDATE users SET failed_login_count=LEAST(failed_login_count+1,5),
                  locked_until=CASE WHEN failed_login_count>=4 THEN ? ELSE locked_until END WHERE id=?
                """,Timestamp.from(now.plusSeconds(900)),userId);
    }

    public void resetPassword(UUID userId, String passwordHash, Instant now, UUID challengeId) {
        // The account row and all role rows are locked by eligible(..., true) in the
        // same transaction. AuthService follows the same GO account-before-session order.
        jdbc.update("UPDATE users SET password_hash=?, failed_login_count=0, locked_until=NULL WHERE id=?", passwordHash,userId);
        jdbc.update("UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", Timestamp.from(now),userId);
        jdbc.update("""
                UPDATE otp_codes SET used_at=GREATEST(?,created_at+interval '1 microsecond')
                WHERE user_id=? AND left(purpose,6)='EMAIL_' AND purpose <> 'EMAIL_VERIFIED'
                  AND (used_at IS NULL OR used_at=created_at)
                """, Timestamp.from(now),userId);
        jdbc.update("""
                INSERT INTO notifications(user_id,type,body,dedup_key)
                VALUES(?,'PASSWORD_RESET','Mật khẩu SmartPark của bạn đã được đặt lại. Nếu không phải bạn, hãy liên hệ hỗ trợ.','email-reset-' || ?)
                """,userId,challengeId.toString());
    }
}