package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.request.ControlChangePasswordRequest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.Map;
import java.util.UUID;

@Service
public class ControlOwnPasswordService {
    private final JdbcTemplate jdbc;
    private final TenantAuthorizationService authorization;
    private final PasswordEncoder passwords;
    private final AuditService audit;
    private final Clock clock;

    public ControlOwnPasswordService(JdbcTemplate jdbc, TenantAuthorizationService authorization,
                                     PasswordEncoder passwords, AuditService audit, Clock clock) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.passwords = passwords;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional(noRollbackFor = ApiException.class)
    public Map<String,Object> change(ControlChangePasswordRequest request) {
        var principal = authorization.requireControlRole();
        String current = request.currentPassword(), next = request.newPassword();
        if (current.getBytes(StandardCharsets.UTF_8).length > 72 || next.getBytes(StandardCharsets.UTF_8).length > 72
                || next.length() < 12 || next.equals(current)
                || next.codePoints().noneMatch(Character::isLetter)
                || next.codePoints().noneMatch(Character::isDigit)) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "New password must be distinct, 12–72 UTF-8 bytes, with letters and digits.");
        }
        // Lock the account before the session, matching login/refresh/OTP issuance.
        var rows = jdbc.queryForList("SELECT password_hash,status,locked_until FROM users WHERE id=? FOR UPDATE",principal.userId());
        var now = clock.instant();
        if (rows.size()!=1 || !"ACTIVE".equals(rows.getFirst().get("status"))
                || (rows.getFirst().get("locked_until") instanceof Timestamp locked && locked.toInstant().isAfter(now))) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }
        var grants = jdbc.queryForList("""
                SELECT role FROM user_roles WHERE user_id=? AND lot_id IS NULL
                AND status='ACTIVE' AND role IN ('SYS_ADMIN','SYS_ACCOUNTANT','SYS_SUPPORT') FOR UPDATE
                """,String.class,principal.userId());
        if (principal.grants().stream().noneMatch(g -> g.lotId()==null && grants.contains(g.role().name()))) {
            throw new ApiException(ErrorCode.FORBIDDEN);
        }
        if (jdbc.queryForList("""
                SELECT id FROM auth_sessions WHERE id=? AND user_id=? AND portal='CONTROL'
                  AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at>? FOR UPDATE
                """,UUID.class,principal.authSessionId(),principal.userId(),Timestamp.from(now)).isEmpty()) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }
        String hash=(String)rows.getFirst().get("password_hash");
        if (!passwords.matches(current,hash)) {
            jdbc.update("UPDATE users SET failed_login_count=failed_login_count+1, locked_until=CASE WHEN failed_login_count+1>=5 THEN ? ELSE locked_until END WHERE id=?",
                    Timestamp.from(now.plusSeconds(15*60)),principal.userId());
            audit.record(principal.userId(),null,"CONTROL_PASSWORD_CHANGE_FAILED","USER",principal.userId(),null,
                    Map.of("reason","INVALID_CURRENT_PASSWORD"),"Invalid current password");
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS,"Current password is incorrect.");
        }
        if (passwords.matches(next,hash)) throw new ApiException(ErrorCode.VALIDATION_ERROR,"New password must differ from current password.");
        jdbc.update("UPDATE users SET password_hash=?,must_change_password=FALSE,failed_login_count=0,locked_until=NULL WHERE id=?",passwords.encode(next),principal.userId());
        int revoked=jdbc.update("UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL",
                Timestamp.from(now),principal.userId(),principal.authSessionId());
        audit.record(principal.userId(),null,"CONTROL_PASSWORD_CHANGED","USER",principal.userId(),
                null,Map.of("revokedOtherSessions",revoked),"Control user changed their own password");
        return Map.of("status","PASSWORD_UPDATED","revokedOtherSessions",revoked);
    }
}
