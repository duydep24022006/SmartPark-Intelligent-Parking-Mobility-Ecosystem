package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.security.JwtService;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.common.security.TotpService;
import com.smartpark.config.SandboxSecurityProperties;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.AuthDtos;
import com.smartpark.modules.identity.entity.AuthSessionEntity;
import com.smartpark.modules.identity.entity.UserEntity;
import com.smartpark.modules.identity.entity.UserRoleEntity;
import com.smartpark.modules.identity.repository.AuthSessionRepository;
import com.smartpark.modules.identity.repository.UserRepository;
import com.smartpark.modules.identity.repository.UserRoleRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Identity & authentication service enforcing SRS FR-M1-03..06 and BE-03:
 * - Portal-isolated login (CONTROL / PARTNER / GO)
 * - 5-attempt lockout without revealing account existence
 * - Mandatory 2FA on CONTROL portal
 * - Rotating opaque refresh tokens with family reuse revocation
 */
@Service
public class AuthService {

    private static final int MAX_FAILED_LOGIN_ATTEMPTS = 5;
    private static final long LOCKOUT_MINUTES = 15;

    private final UserRepository userRepository;
    private final UserRoleRepository userRoleRepository;
    private final AuthSessionRepository authSessionRepository;
    private final PasswordEncoder passwordEncoder;
    private final JwtService jwtService;
    private final AuditService auditService;
    private final Clock clock;
    private final boolean sandboxStaticTwoFaAllowed;
    private final TotpService totpService;
    private StagingPrivilegedEmailOtpPolicy stagingEmailPolicy;
    @Autowired private GoStrictEmailOtpPolicy strict;
    @Autowired private com.smartpark.modules.identity.repository.GoEmailOtpRepository goOtp;
    private boolean strictGo(PortalType portal){return portal==PortalType.GO && strict!=null && strict.required();}

    public AuthService(UserRepository userRepository,
                       UserRoleRepository userRoleRepository,
                       AuthSessionRepository authSessionRepository,
                       PasswordEncoder passwordEncoder,
                       JwtService jwtService,
                       AuditService auditService,
                       Clock clock) {
        this(userRepository, userRoleRepository, authSessionRepository, passwordEncoder, jwtService, auditService, clock,
                new SandboxSecurityProperties(true, false), null, new TotpService(""));
    }

    public AuthService(UserRepository userRepository,
                       UserRoleRepository userRoleRepository,
                       AuthSessionRepository authSessionRepository,
                       PasswordEncoder passwordEncoder,
                       JwtService jwtService,
                       AuditService auditService,
                       Clock clock,
                       SandboxSecurityProperties sandboxProperties,
                       Environment environment) {
        this(userRepository, userRoleRepository, authSessionRepository, passwordEncoder, jwtService, auditService, clock,
                sandboxProperties, environment, new TotpService(""));
    }

    @Autowired
    public AuthService(UserRepository userRepository,
                       UserRoleRepository userRoleRepository,
                       AuthSessionRepository authSessionRepository,
                       PasswordEncoder passwordEncoder,
                       JwtService jwtService,
                       AuditService auditService,
                       Clock clock,
                       SandboxSecurityProperties sandboxProperties,
                       Environment environment,
                       TotpService totpService) {
        this.userRepository = userRepository;
        this.userRoleRepository = userRoleRepository;
        this.authSessionRepository = authSessionRepository;
        this.passwordEncoder = passwordEncoder;
        this.jwtService = jwtService;
        this.auditService = auditService;
        this.clock = clock;
        this.sandboxStaticTwoFaAllowed = sandboxProperties != null && sandboxProperties.isSandboxAllowed(environment);
        this.totpService = totpService != null ? totpService : new TotpService("");
    }

    @Autowired
    void setStagingEmailPolicy(StagingPrivilegedEmailOtpPolicy policy) {
        this.stagingEmailPolicy=policy;
    }
    public record LoginResult(AuthDtos.AuthTokenResponse response, String rawRefreshToken) {
    }

    @Transactional(noRollbackFor = ApiException.class)
    public LoginResult login(AuthDtos.LoginRequest request) {
        // Retired strict-GO entry point must not disclose password or account validity.
        if(strictGo(request.portal())) throw new ApiException(ErrorCode.TWO_FA_REQUIRED);
        Instant now = clock.instant();
        // A password change serializes all portal login attempts under the same account lock.
        UserEntity user = userRepository.findGoByIdentifierForUpdate(request.identifier().trim())
                .orElseThrow(() -> new ApiException(ErrorCode.INVALID_CREDENTIALS, "Thông tin đăng nhập không chính xác"));

        if (user.isTemporarilyLocked(now)) {
            throw new ApiException(ErrorCode.ACCOUNT_LOCKED, "Tài khoản tạm khóa do đăng nhập sai nhiều lần, vui lòng thử lại sau");
        }

        // SRS FR-M1-04: Verify password BEFORE revealing account status (prevents user enumeration on suspended accounts)
        if (!passwordEncoder.matches(request.password(), user.getPasswordHash())) {
            user.recordFailedLogin(now, MAX_FAILED_LOGIN_ATTEMPTS, LOCKOUT_MINUTES);
            userRepository.save(user);
            auditService.record(user.getId(), null, "AUTH_LOGIN_FAILED", "USER", user.getId(),
                    null, Map.of("portal", request.portal().name(), "failedCount", user.getFailedLoginCount()), "Invalid password");
            if (user.isTemporarilyLocked(now)) {
                throw new ApiException(ErrorCode.ACCOUNT_LOCKED, "Tài khoản tạm khóa do đăng nhập sai 5 lần liên tiếp");
            }
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS, "Thông tin đăng nhập không chính xác");
        }

        if (!"ACTIVE".equals(user.getStatus())) {
            throw new ApiException(ErrorCode.FORBIDDEN, "Tài khoản hiện không khả dụng");
        }

        List<SmartParkPrincipal.RoleGrant> portalGrants = loadPortalGrants(user.getId(), request.portal());
        if (portalGrants.isEmpty()) {
            throw new ApiException(ErrorCode.FORBIDDEN, "Tài khoản không có quyền truy cập cổng " + request.portal().name());
        }

        // Only explicit staging account mappings switch methods. Match immutable user ID
        // regardless of login identifier/email drift, so phone/SmartID cannot bypass it.
        if (stagingEmailPolicy!=null && stagingEmailPolicy.requiresEmail(user.getId(),request.portal())) {
            throw new ApiException(ErrorCode.TWO_FA_REQUIRED,"Tài khoản staging yêu cầu mã OTP qua email");
        }
        // SRS FR-M1-06 / BE-03: Control portal requires 2FA; invalid TOTP attempts count toward 5-attempt lockout.
        // Production enforces dynamic RFC 6238 TOTP (AES-256-GCM encrypted secret + +-30s skew + replay guard).
        // Legacy static BCrypt 2FA hashes are strictly restricted to non-production dev/test sandboxes.
        if (request.portal() == PortalType.CONTROL) {
            if (!user.isTwoFaEnabled() || user.getTwoFaSecretHash() == null || user.getTwoFaSecretHash().isBlank()) {
                throw new ApiException(ErrorCode.TWO_FA_REQUIRED, "Tài khoản quản trị bắt buộc kích hoạt xác thực 2 bước (2FA)");
            }
            if (request.totpCode() == null || request.totpCode().isBlank()) {
                throw new ApiException(ErrorCode.TWO_FA_REQUIRED, "Mã xác thực 2FA không hợp lệ hoặc bị thiếu");
            }
            boolean totpValid;
            if (totpService.isEncryptedTotpSecret(user.getTwoFaSecretHash())) {
                totpValid = totpService.verifyCode(user.getId(), user.getTwoFaSecretHash(), request.totpCode().trim(), now);
            } else {
                if (!sandboxStaticTwoFaAllowed) {
                    throw new ApiException(ErrorCode.TWO_FA_REQUIRED, "Môi trường production yêu cầu xác thực TOTP động chuẩn RFC 6238");
                }
                totpValid = passwordEncoder.matches(request.totpCode().trim(), user.getTwoFaSecretHash());
            }
            if (!totpValid) {
                user.recordFailedLogin(now, MAX_FAILED_LOGIN_ATTEMPTS, LOCKOUT_MINUTES);
                userRepository.save(user);
                auditService.record(user.getId(), null, "AUTH_LOGIN_FAILED", "USER", user.getId(),
                        null, Map.of("portal", request.portal().name(), "reason", "INVALID_2FA", "failedCount", user.getFailedLoginCount()),
                        "Invalid 2FA code");
                if (user.isTemporarilyLocked(now)) {
                    throw new ApiException(ErrorCode.ACCOUNT_LOCKED, "Tài khoản tạm khóa do nhập sai 2FA 5 lần liên tiếp");
                }
                throw new ApiException(ErrorCode.TWO_FA_REQUIRED, "Mã xác thực 2FA không chính xác");
            }
        }

        user.resetFailedLogins();
        userRepository.save(user);

        String deviceLabel = (request.deviceLabel() == null || request.deviceLabel().isBlank())
                ? request.portal().name() + "-Web"
                : request.deviceLabel().trim();

        return createSessionAndIssueTokens(user, request.portal(), portalGrants, UUID.randomUUID(), deviceLabel, now);
    }

    @Transactional(noRollbackFor = ApiException.class)
    public LoginResult refresh(String rawRefreshToken, String deviceLabel) {
        if (rawRefreshToken == null || rawRefreshToken.isBlank()) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED, "Thiếu refresh token");
        }
        Instant now = clock.instant();
        String hash = TokenHasher.sha256Hex(rawRefreshToken.trim());
        // Password changes revoke other sessions under the account lock. All portals
        // acquire it before rotating a session, preventing a concurrent successor from escaping revocation.
        UUID refreshUserId = authSessionRepository.findUserIdForToken(hash)
                .orElseThrow(() -> new ApiException(ErrorCode.AUTH_REQUIRED));
        if (userRepository.findGoByIdForUpdate(refreshUserId).isEmpty()) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }
        AuthSessionEntity session = authSessionRepository.findByRefreshTokenHash(hash)
                .orElseThrow(() -> new ApiException(ErrorCode.AUTH_REQUIRED, "Phiên đăng nhập không hợp lệ"));

        if (!session.getUserId().equals(refreshUserId)) {
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }

        if(strictGo(session.getPortal()) && (!session.isGoPasswordEmailVerified() ||
                !goOtp.strictDriverEligible(session.getUserId(),now,true))){
            authSessionRepository.revokeFamily(session.getFamilyId(),now);
            throw new ApiException(ErrorCode.AUTH_REQUIRED);
        }
        // SRS BE-03: Refresh token reuse detection -> revoke entire session family immediately
        if (session.getRotatedAt() != null || session.getRevokedAt() != null) {
            authSessionRepository.revokeFamily(session.getFamilyId(), now);
            auditService.record(session.getUserId(), null, "AUTH_REFRESH_REUSE_REVOKED", "AUTH_SESSION", session.getId(),
                    null, Map.of("familyId", session.getFamilyId().toString()), "Detected refresh token reuse");
            throw new ApiException(ErrorCode.AUTH_REQUIRED, "Phát hiện bất thường phiên đăng nhập, vui lòng đăng nhập lại");
        }

        if (!session.getExpiresAt().isAfter(now)) {
            session.revoke(now);
            authSessionRepository.save(session);
            throw new ApiException(ErrorCode.AUTH_REQUIRED, "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại");
        }

        UserEntity user = userRepository.findById(session.getUserId())
                .filter(u -> "ACTIVE".equals(u.getStatus()))
                .orElseThrow(() -> new ApiException(ErrorCode.FORBIDDEN, "Tài khoản không khả dụng"));

        List<SmartParkPrincipal.RoleGrant> portalGrants = loadPortalGrants(user.getId(), session.getPortal());
        if (portalGrants.isEmpty()) {
            authSessionRepository.revokeFamily(session.getFamilyId(), now);
            throw new ApiException(ErrorCode.FORBIDDEN, "Quyền truy cập đã bị thu hồi");
        }

        session.markRotated(now);
        authSessionRepository.save(session);

        String effectiveDevice = (deviceLabel == null || deviceLabel.isBlank()) ? session.getDeviceLabel() : deviceLabel.trim();
        return createSessionAndIssueTokens(user, session.getPortal(), portalGrants, session.getFamilyId(), effectiveDevice, now,session.isGoPasswordEmailVerified());
    }

    @Transactional
    public void logoutCurrent(SmartParkPrincipal principal) {
        Instant now = clock.instant();
        authSessionRepository.findById(principal.authSessionId()).ifPresent(session -> {
            session.revoke(now);
            authSessionRepository.save(session);
        });
        auditService.record(principal.userId(), null, "AUTH_LOGOUT", "AUTH_SESSION", principal.authSessionId(),
                null, Map.of("portal", principal.portal().name()), "User logout");
    }

    @Transactional
    public void logoutAll(SmartParkPrincipal principal) {
        Instant now = clock.instant();
        int revokedCount = authSessionRepository.revokeAllForUser(principal.userId(), now);
        auditService.record(principal.userId(), null, "AUTH_LOGOUT_ALL", "USER", principal.userId(),
                null, Map.of("revokedSessions", revokedCount), "User logout all devices");
    }

    @Transactional(readOnly = true)
    public AuthDtos.AuthenticatedUserResponse getProfile(SmartParkPrincipal principal) {
        UserEntity user = userRepository.findById(principal.userId())
                .orElseThrow(() -> new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy hồ sơ người dùng"));
        List<AuthDtos.RoleGrantDto> roles = principal.grants().stream()
                .map(g -> new AuthDtos.RoleGrantDto(g.role(), g.lotId()))
                .toList();
        return new AuthDtos.AuthenticatedUserResponse(
                user.getId(),
                user.getSmartId(),
                user.getFullName(),
                user.getEmail(),
                maskPhone(user.getPhone()),
                principal.portal(),
                user.isTwoFaEnabled(),
                roles,
                clock.instant()
        );
    }

    // Only the package-local, unforgeable result of a successful Go email challenge
    // can reach this path. The caller holds the account and grant locks in the same
    // transaction as challenge consumption; no password/TOTP flow is replaced.
    LoginResult issueGoEmailSession(GoEmailOtpAccountService.VerifiedDriver proof, String deviceLabel) {
        if (strictGo(PortalType.GO) || proof == null || !org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        }
        Instant now = clock.instant();
        UserEntity user = userRepository.findById(proof.userId())
                .filter(u -> "ACTIVE".equals(u.getStatus()) && !u.isTemporarilyLocked(now) && !u.isTwoFaEnabled())
                .orElseThrow(() -> new ApiException(ErrorCode.INVALID_CREDENTIALS));
        var grants = loadPortalGrants(user.getId(), PortalType.GO);
        if (grants.size() != 1 || grants.getFirst().role() != com.smartpark.common.domain.RoleName.DRIVER) {
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        }
        user.resetFailedLogins();
        userRepository.save(user);
        return createSessionAndIssueTokens(user, PortalType.GO, grants, UUID.randomUUID(),
                deviceLabel == null || deviceLabel.isBlank() ? "GO-Web" : deviceLabel.trim(), now);
    }

    LoginResult issueGoPasswordEmailSession(GoEmailOtpAccountService.VerifiedPasswordDriver proof,String deviceLabel){
        if(!strictGo(PortalType.GO) || proof==null ||
                !org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive())
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        Instant now=clock.instant();
        UserEntity user=userRepository.findById(proof.userId())
                .filter(u->"ACTIVE".equals(u.getStatus())&&!u.isTemporarilyLocked(now)&&!u.isTwoFaEnabled()
                        &&u.getTwoFaSecretHash()==null).orElseThrow(()->new ApiException(ErrorCode.INVALID_CREDENTIALS));
        String email;
        try{email=EmailOtpService.normalizedEmail(user.getEmail());}
        catch(IllegalArgumentException e){throw new ApiException(ErrorCode.INVALID_CREDENTIALS);}
        var grants=loadPortalGrants(user.getId(),PortalType.GO);
        if(!proof.matches(email,user.getPasswordHash()) || grants.size()!=1 ||
                grants.getFirst().role()!=com.smartpark.common.domain.RoleName.DRIVER || grants.getFirst().lotId()!=null)
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        user.resetFailedLogins();userRepository.save(user);
        return createSessionAndIssueTokens(user,PortalType.GO,grants,UUID.randomUUID(),
                deviceLabel==null||deviceLabel.isBlank()?"GO-Web":deviceLabel.trim(),now,true);
    }

    // Only the unforgeable package-local proof from atomic email challenge
    // consumption can mint this explicitly approved staging portal session.
    LoginResult issueStagingPrivilegedEmailSession(StagingPrivilegedEmailOtpService.VerifiedPrivilege proof,String deviceLabel) {
        if(proof==null || stagingEmailPolicy==null || !stagingEmailPolicy.enabled()
                || !org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        }
        Instant now=clock.instant();
        var user=userRepository.findById(proof.userId())
                .filter(u->"ACTIVE".equals(u.getStatus())&&!u.isTemporarilyLocked(now))
                .orElseThrow(()->new ApiException(ErrorCode.INVALID_CREDENTIALS));
        String email;
        try{email=EmailOtpService.normalizedEmail(user.getEmail());}
        catch(IllegalArgumentException e){throw new ApiException(ErrorCode.INVALID_CREDENTIALS);}
        var approved=stagingEmailPolicy.approved(proof.portal(),email);
        var grants=loadPortalGrants(user.getId(),proof.portal());
        if(approved==null || !approved.userId().equals(user.getId()) || !email.equals(proof.email())
                || grants.isEmpty() || !proof.matches(user.getPasswordHash(),grants))throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        user.resetFailedLogins();userRepository.save(user);
        UUID family=UUID.randomUUID();
        var result=createSessionAndIssueTokens(user,proof.portal(),grants,family,
                deviceLabel==null||deviceLabel.isBlank()?proof.portal().name()+"-Web":deviceLabel.trim(),now);
        // Separate immutable provenance for explicit staging cutover/session revocation.
        auditService.record(user.getId(),null,"STAGING_EMAIL_OTP_LOGIN","AUTH_SESSION_FAMILY",family,
                null,Map.of("portal",proof.portal().name()),"Staging password and email challenge verified");
        return result;
    }
    private LoginResult createSessionAndIssueTokens(UserEntity user,
                                                    PortalType portal,
                                                    List<SmartParkPrincipal.RoleGrant> grants,
                                                    UUID familyId,
                                                    String deviceLabel,
                                                    Instant now) {
        return createSessionAndIssueTokens(user,portal,grants,familyId,deviceLabel,now,false);
    }

    private LoginResult createSessionAndIssueTokens(UserEntity user,PortalType portal,
                                                     List<SmartParkPrincipal.RoleGrant> grants,UUID familyId,
                                                     String deviceLabel,Instant now,boolean verified) {
        if(strictGo(portal) && !verified) throw new ApiException(ErrorCode.INVALID_CREDENTIALS);
        String rawRefreshToken = TokenHasher.generateOpaqueToken();
        UUID sessionId = UUID.randomUUID();
        AuthSessionEntity authSession = new AuthSessionEntity(
                sessionId,
                now,
                user.getId(),
                familyId,
                portal,
                TokenHasher.sha256Hex(rawRefreshToken),
                deviceLabel,
                now.plusSeconds(jwtService.refreshTtlSeconds()),verified
        );
        authSessionRepository.save(authSession);

        SmartParkPrincipal principal = new SmartParkPrincipal(user.getId(), user.getSmartId(), portal, sessionId, grants);
        String accessToken = jwtService.issueAccessToken(principal);

        auditService.record(user.getId(), null, "AUTH_LOGIN_SUCCESS", "AUTH_SESSION", sessionId,
                null, Map.of("portal", portal.name(), "familyId", familyId.toString()), null);

        List<AuthDtos.RoleGrantDto> roleDtos = grants.stream()
                .map(g -> new AuthDtos.RoleGrantDto(g.role(), g.lotId()))
                .toList();

        AuthDtos.AuthTokenResponse response = new AuthDtos.AuthTokenResponse(
                accessToken,
                "Bearer",
                jwtService.accessTtlSeconds(),
                user.getId(),
                user.getSmartId(),
                user.getFullName(),
                portal,
                roleDtos
        );
        return new LoginResult(response, rawRefreshToken);
    }

    private List<SmartParkPrincipal.RoleGrant> loadPortalGrants(UUID userId, PortalType portal) {
        List<UserRoleEntity> activeRoles = userRoleRepository.findByUserIdAndStatus(userId, "ACTIVE");
        return activeRoles.stream()
                .filter(ur -> ur.getRole().portalType() == portal)
                .map(ur -> new SmartParkPrincipal.RoleGrant(ur.getRole(), ur.getLotId()))
                .toList();
    }

    private String maskPhone(String phone) {
        if (phone == null || phone.isBlank()) return null;
        if (phone.length() < 6) {
            return "***";
        }
        return phone.substring(0, 3) + "****" + phone.substring(phone.length() - 3);
    }
}
