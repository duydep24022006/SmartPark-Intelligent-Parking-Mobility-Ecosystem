package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.request.ChangePasswordRequest;
import com.smartpark.modules.identity.dto.request.UpdateGoProfileRequest;
import com.smartpark.modules.identity.dto.AuthDtos;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class GoAccountService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final PasswordEncoder passwordEncoder;
    private final AuditService auditService;
    private final AuthService authService;
    private final Clock clock;

    public GoAccountService(JdbcTemplate jdbcTemplate,
                            TenantAuthorizationService tenantAuthorizationService,
                            PasswordEncoder passwordEncoder,
                            AuditService auditService,
                            AuthService authService,
                            Clock clock) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.passwordEncoder = passwordEncoder;
        this.auditService = auditService;
        this.authService = authService;
        this.clock = clock;
    }

    @Transactional
    public AuthDtos.AuthenticatedUserResponse updateProfile(UpdateGoProfileRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT full_name FROM users WHERE id = ?", principal.userId()
        );
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy hồ sơ người dùng");
        }
        String oldName = (String) rows.getFirst().get("full_name");
        String newName = request.fullName().trim();
        jdbcTemplate.update("UPDATE users SET full_name = ? WHERE id = ?", newName, principal.userId());

        auditService.record(
                principal.userId(),
                null,
                "GO_PROFILE_UPDATED",
                "USER",
                principal.userId(),
                Map.of("fullName", oldName),
                Map.of("fullName", newName),
                "Khách hàng cập nhật tên hiển thị SmartPark Go"
        );
        return authService.getProfile(principal);
    }

    @Transactional
    public Map<String, Object> changePassword(ChangePasswordRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireGoUser();
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT password_hash, status FROM users WHERE id = ? FOR UPDATE", principal.userId()
        );
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy tài khoản người dùng");
        }
        // Match GO reset/login/refresh account-before-session lock order. A request
        // authenticated before reset may not reuse its old credential or revoked session.
        Instant now = clock.instant();
        if (!"ACTIVE".equals(rows.getFirst().get("status")) ||
                jdbcTemplate.queryForList("""
                        SELECT id FROM auth_sessions
                        WHERE id = ? AND user_id = ? AND portal = 'GO'
                          AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at > ?
                        FOR UPDATE
                        """, UUID.class, principal.authSessionId(), principal.userId(), Timestamp.from(now)).isEmpty()) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }
        String currentHash = (String) rows.getFirst().get("password_hash");
        if (!passwordEncoder.matches(request.currentPassword(), currentHash)) {
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS, "Mật khẩu hiện tại không chính xác");
        }
        if (request.currentPassword().equals(request.newPassword())) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Mật khẩu mới phải khác mật khẩu hiện tại");
        }

        String nextHash = passwordEncoder.encode(request.newPassword());
        jdbcTemplate.update(
                "UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?",
                nextHash, principal.userId()
        );
        // Thu hồi toàn bộ phiên trên các thiết bị khác, giữ lại phiên hiện tại
        int revokedOthers = jdbcTemplate.update("""
                UPDATE auth_sessions
                SET revoked_at = ?
                WHERE user_id = ? AND id <> ? AND revoked_at IS NULL
                """, Timestamp.from(now), principal.userId(), principal.authSessionId());

        auditService.record(
                principal.userId(),
                null,
                "GO_PASSWORD_CHANGED",
                "USER",
                principal.userId(),
                null,
                Map.of("revokedOtherSessions", revokedOthers),
                "Khách hàng đổi mật khẩu thành công trên SmartPark Go"
        );
        return Map.of("status", "PASSWORD_UPDATED", "revokedOtherSessions", revokedOthers);
    }
}
