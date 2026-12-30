package com.smartpark.modules.lot.service;

import com.smartpark.common.util.ControlCredentialSupport;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.lot.dto.request.CreatePartnerLotRequest;
import com.smartpark.modules.lot.dto.request.UpdateLotLocationRequest;
import com.smartpark.modules.lot.dto.response.CreatePartnerLotResponse;
import com.smartpark.modules.lot.dto.response.LotLocationResponse;
import com.smartpark.config.CacheConfig;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Domain service for Partner Onboarding & Lot Provisioning (SRS S03, S18-S20, BE-03, BE-05).
 * Enforces strong random initial credentials, strict owner account validation, and duplicate guards.
 */
@Service
public class PartnerManagementService {

    private static final List<String> ALL_CAPABILITIES = List.of(
            "MANUAL_ENTRY", "QR_SCAN", "PHOTO_CAPTURE", "RESIDENT_MANAGEMENT",
            "MONTHLY_PASS", "GUEST_PARKING", "CASH_PAYMENT", "WALLET_PAYMENT",
            "RESERVATION", "SHIFT_MANAGEMENT", "MULTI_GATE", "ALPR", "AUTO_BARRIER"
    );

    private static final Set<String> PLATFORM_ROLES = Set.of("SYS_ADMIN", "SYS_ACCOUNTANT", "SYS_SUPPORT");

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;
    private final PasswordEncoder passwordEncoder;

    public PartnerManagementService(JdbcTemplate jdbcTemplate,
                                    TenantAuthorizationService tenantAuthorizationService,
                                    AuditService auditService,
                                    PasswordEncoder passwordEncoder) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
        this.passwordEncoder = passwordEncoder;
    }

    @CacheEvict(cacheNames = CacheConfig.CACHE_PUBLIC_LOTS, allEntries = true)
    @Transactional
    public CreatePartnerLotResponse createPartnerLot(CreatePartnerLotRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireControlRole(RoleName.SYS_ADMIN);
        if (request == null || request.lotName() == null || request.lotName().trim().length() < 3) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Tên bãi xe phải có ít nhất 3 ký tự");
        }
        String lotName = request.lotName().trim();
        String email = ControlCredentialSupport.requireValidEmail(request.ownerEmail(), "Email chủ bãi");
        String phone = ControlCredentialSupport.requireValidPhone(request.ownerPhone(), "số điện thoại chủ bãi");

        if (request.motorbikeCapacity() < 0 || request.carCapacity() < 0 || (request.motorbikeCapacity() + request.carCapacity()) < 1) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Tổng sức chứa bãi xe phải lớn hơn hoặc bằng 1 chỗ và không âm");
        }
        String lotType = ControlCredentialSupport.normalizeOptionalEnum(
                request.lotType(),
                Set.of("HOUSEHOLD", "MINI_APARTMENT", "RESIDENTIAL", "OFFICE", "COMMERCIAL", "PUBLIC"),
                "COMMERCIAL",
                "Loại hình bãi xe"
        );
        String opMode = ControlCredentialSupport.normalizeOptionalEnum(
                request.operatingMode(),
                Set.of("MANUAL", "SEMI_AUTOMATED", "AUTOMATED"),
                "MANUAL",
                "Chế độ vận hành"
        );
        String env = ControlCredentialSupport.normalizeOptionalEnum(
                request.environment(),
                Set.of("INDOOR", "OUTDOOR"),
                "OUTDOOR",
                "Môi trường bãi"
        );
        double lat = request.latitude() != null ? request.latitude() : 21.028500;
        double lng = request.longitude() != null ? request.longitude() : 105.854200;
        String locationSource = ControlCredentialSupport.normalizeOptionalEnum(
                request.locationSource(),
                Set.of("GPS", "COORDINATE", "GOOGLE_MAPS"),
                "COORDINATE",
                "Nguồn định vị bãi xe"
        );
        String address = (request.address() == null || request.address().isBlank())
                ? String.format(java.util.Locale.US, "Tọa độ Google Maps (%.6f, %.6f)", lat, lng)
                : request.address().trim();
        String ownerName = (request.ownerFullName() == null || request.ownerFullName().isBlank())
                ? "Chủ bãi " + lotName
                : request.ownerFullName().trim();

        // Advisory transaction lock on owner email to serialize concurrent onboarding for the same email
        jdbcTemplate.queryForObject("SELECT pg_advisory_xact_lock(hashtext(?))", Object.class, "PARTNER_ONBOARD:" + email);

        List<Map<String, Object>> existingUsers = jdbcTemplate.queryForList(
                "SELECT id, full_name, status, phone FROM users WHERE LOWER(email) = ?",
                email
        );

        UUID ownerId;
        boolean createdNewAccount = false;
        if (existingUsers.isEmpty()) {
            Integer phoneDup = jdbcTemplate.queryForObject("SELECT COUNT(*) FROM users WHERE phone = ?", Integer.class, phone);
            if (phoneDup != null && phoneDup > 0) {
                throw new ApiException(ErrorCode.VERSION_CONFLICT, "Số điện thoại chủ bãi đã được sử dụng bởi tài khoản khác");
            }
            ownerId = UUID.randomUUID();
            String smartId = ControlCredentialSupport.generateSmartId("SP-OWN-");
            String randomTempPassword = ControlCredentialSupport.generateTemporaryPassword();
            try {
                jdbcTemplate.update(
                        """
                        INSERT INTO users (id, email, phone, smart_id, full_name, password_hash, status, phone_verified, two_fa_enabled, must_change_password)
                        VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', FALSE, FALSE, TRUE)
                        """,
                        ownerId, email, phone, smartId, ownerName, passwordEncoder.encode(randomTempPassword)
                );
                createdNewAccount = true;
            } catch (DataIntegrityViolationException ex) {
                throw new ApiException(ErrorCode.VERSION_CONFLICT, "Email hoặc số điện thoại chủ bãi đã tồn tại (xung đột đồng thời)");
            }
        } else {
            Map<String, Object> existing = existingUsers.getFirst();
            ownerId = (UUID) existing.get("id");
            // Email-only Go accounts may not be promoted to OWNER by merely supplying
            // an unverified phone in an onboarding form. Existing phone-bearing accounts
            // retain their previous onboarding behavior; do not overwrite their phone.
            if (!(existing.get("phone") instanceof String storedPhone) || storedPhone.isBlank()) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR,
                        "Tài khoản chưa có số điện thoại; cần bổ sung qua quy trình xác minh trước khi gán quyền chủ bãi.");
            }
            String status = (String) existing.get("status");
            if (!"ACTIVE".equals(status)) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Tài khoản chủ bãi hiện hữu đang ở trạng thái " + status + ", không thể gán bãi mới");
            }
            List<String> existingRoles = jdbcTemplate.queryForList(
                    "SELECT role FROM user_roles WHERE user_id = ? AND status = 'ACTIVE'",
                    String.class,
                    ownerId
            );
            boolean isPlatformStaff = existingRoles.stream().anyMatch(PLATFORM_ROLES::contains);
            if (isPlatformStaff) {
                throw new ApiException(ErrorCode.FORBIDDEN, "Không thể gán quyền Chủ bãi cho tài khoản nhân sự quản trị nền tảng Control");
            }
            Integer suspendedOwned = jdbcTemplate.queryForObject(
                    """
                    SELECT COUNT(*)
                    FROM lots l
                    JOIN user_roles ur ON ur.lot_id = l.id AND ur.role = 'OWNER' AND ur.status = 'ACTIVE'
                    WHERE ur.user_id = ? AND l.status = 'SUSPENDED'
                    """,
                    Integer.class,
                    ownerId
            );
            if (suspendedOwned != null && suspendedOwned > 0) {
                throw new ApiException(ErrorCode.FORBIDDEN, "Chủ bãi này đang có bãi xe bị tạm ngưng vi phạm — không được phép đăng ký thêm bãi mới");
            }
            if (request.nationalIdNumber() != null && !request.nationalIdNumber().isBlank()) {
                List<String> existingCccds = jdbcTemplate.queryForList(
                        "SELECT DISTINCT national_id_number FROM partner_kyc_profiles WHERE owner_user_id = ? AND national_id_number ~ '^[0-9]{12}$'",
                        String.class,
                        ownerId
                );
                if (!existingCccds.isEmpty() && !existingCccds.contains(request.nationalIdNumber().trim())) {
                    throw new ApiException(ErrorCode.VERSION_CONFLICT, "Số CCCD cung cấp không khớp với số CCCD đã định danh trước đó của chủ bãi này");
                }
            }
            ownerName = (String) existing.get("full_name");
        }

        String nationalId = (request.nationalIdNumber() != null && !request.nationalIdNumber().isBlank())
                ? request.nationalIdNumber().trim()
                : "CHUA_BO_SUNG";
        if (!"CHUA_BO_SUNG".equals(nationalId)) {
            if (!nationalId.matches("^\\d{12}$")) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Số CCCD chủ bãi phải gồm đúng 12 chữ số");
            }
            Integer suspendedByCccd = jdbcTemplate.queryForObject(
                    """
                    SELECT COUNT(*)
                    FROM partner_kyc_profiles pk
                    JOIN lots l ON l.id = pk.lot_id
                    WHERE pk.national_id_number = ? AND l.status = 'SUSPENDED'
                    """,
                    Integer.class,
                    nationalId
            );
            if (suspendedByCccd != null && suspendedByCccd > 0) {
                throw new ApiException(ErrorCode.FORBIDDEN, "Số CCCD này đang liên kết với một bãi xe bị tạm ngưng vi phạm — từ chối mở hồ sơ mới");
            }
        }

        Integer dupLot = jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*)
                FROM lots l
                JOIN user_roles ur ON ur.lot_id = l.id AND ur.role = 'OWNER' AND ur.status = 'ACTIVE'
                WHERE ur.user_id = ? AND LOWER(l.name) = LOWER(?)
                """,
                Integer.class,
                ownerId,
                lotName
        );
        if (dupLot != null && dupLot > 0) {
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Chủ bãi này đã có bãi xe trùng tên \"" + lotName + "\"");
        }

        UUID lotId = UUID.randomUUID();
        try {
            jdbcTemplate.update(
                    """
                    INSERT INTO lots (id, name, address, latitude, longitude, location_source, location_updated_at, lot_type, environment, operating_mode, ui_preset, status, config_version)
                    VALUES (?, ?, ?, ?, ?, ?, now(), ?, ?, ?, 'STANDARD', 'PENDING', 1)
                    """,
                    lotId, lotName, address, lat, lng, locationSource, lotType, env, opMode
            );
        } catch (DataIntegrityViolationException ex) {
            throw new ApiException(ErrorCode.VERSION_CONFLICT, "Bãi xe trùng tên và địa chỉ này đang được tạo đồng thời");
        }

        jdbcTemplate.update(
                "INSERT INTO user_roles (user_id, role, lot_id, status) VALUES (?, 'OWNER', ?, 'ACTIVE')",
                ownerId, lotId
        );
        if (request.motorbikeCapacity() > 0) {
            int motoCap = request.motorbikeCapacity();
            jdbcTemplate.update(
                    "INSERT INTO lot_capacities (lot_id, vehicle_type, capacity, reservation_quota, version) VALUES (?, 'MOTORBIKE', ?, ?, 1)",
                    lotId, motoCap, Math.min(motoCap, Math.max(0, motoCap / 5))
            );
        }
        if (request.carCapacity() > 0) {
            int carCap = request.carCapacity();
            jdbcTemplate.update(
                    "INSERT INTO lot_capacities (lot_id, vehicle_type, capacity, reservation_quota, version) VALUES (?, 'CAR', ?, ?, 1)",
                    lotId, carCap, Math.min(carCap, Math.max(0, carCap / 5))
            );
        }
        jdbcTemplate.update(
                "INSERT INTO gates (lot_id, code, direction, status) VALUES (?, 'GATE-IN-01', 'ENTRY', 'ACTIVE'), (?, 'GATE-OUT-01', 'EXIT', 'ACTIVE')",
                lotId, lotId
        );
        jdbcTemplate.batchUpdate(
                "INSERT INTO lot_capabilities (lot_id, capability, enabled) VALUES (?, ?, ?)",
                ALL_CAPABILITIES,
                ALL_CAPABILITIES.size(),
                (ps, cap) -> {
                    boolean enabled = (!cap.equals("ALPR") && !cap.equals("AUTO_BARRIER")) || opMode.equals("AUTOMATED");
                    ps.setObject(1, lotId);
                    ps.setString(2, cap);
                    ps.setBoolean(3, enabled);
                }
        );

        String businessLicenseNo = (request.businessLicenseNo() != null && !request.businessLicenseNo().isBlank())
                ? request.businessLicenseNo().trim() : null;
        String sitePermitRef = (request.sitePermitRef() != null && !request.sitePermitRef().isBlank())
                ? request.sitePermitRef().trim() : "CHUA_BO_SUNG";
        String bankName = (request.bankName() != null && !request.bankName().isBlank())
                ? request.bankName().trim() : "CHUA_BO_SUNG";
        String bankAccountNumber = (request.bankAccountNumber() != null && !request.bankAccountNumber().isBlank())
                ? request.bankAccountNumber().trim() : "CHUA_BO_SUNG";
        String bankAccountHolder = (request.bankAccountHolder() != null && !request.bankAccountHolder().isBlank())
                ? request.bankAccountHolder().trim() : ownerName;
        String contractNumber = (request.contractNumber() != null && !request.contractNumber().isBlank())
                ? request.contractNumber().trim() : "CHUA_BO_SUNG";
        long securityDepositVnd = request.securityDepositVnd() != null ? request.securityDepositVnd() : 0L;
        boolean liabilityPledgeSigned = Boolean.TRUE.equals(request.liabilityPledgeSigned());
        String evidenceNotes = (request.evidenceNotes() != null && !request.evidenceNotes().isBlank())
                ? request.evidenceNotes().trim() : null;

        jdbcTemplate.update(
                """
                INSERT INTO partner_kyc_profiles (
                    lot_id, owner_user_id, national_id_number, business_license_no, site_permit_ref,
                    bank_name, bank_account_number, bank_account_holder, contract_number,
                    security_deposit_vnd, liability_pledge_signed, evidence_notes, kyc_status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')
                """,
                lotId, ownerId, nationalId, businessLicenseNo, sitePermitRef,
                bankName, bankAccountNumber, bankAccountHolder, contractNumber,
                securityDepositVnd, liabilityPledgeSigned, evidenceNotes
        );

        if (liabilityPledgeSigned && !"CHUA_BO_SUNG".equals(contractNumber)) {
            Integer nextContractVer = jdbcTemplate.queryForObject(
                    "SELECT COALESCE(MAX(version), 0) + 1 FROM partner_contract_versions WHERE owner_user_id = ?",
                    Integer.class,
                    ownerId
            );
            jdbcTemplate.update(
                    """
                    INSERT INTO partner_contract_versions (owner_user_id, version, status, document_ref)
                    VALUES (?, ?, 'ACTIVE', ?)
                    """,
                    ownerId, nextContractVer != null ? nextContractVer : 1, contractNumber
            );
        }

        Map<String, Object> after = new LinkedHashMap<>();
        after.put("lotName", lotName);
        after.put("lotType", lotType);
        after.put("operatingMode", opMode);
        after.put("status", "PENDING");
        after.put("motorbikeCapacity", request.motorbikeCapacity());
        after.put("carCapacity", request.carCapacity());
        after.put("ownerUserId", ownerId.toString());
        after.put("newOwnerAccountCreated", createdNewAccount);
        after.put("liabilityPledgeSigned", liabilityPledgeSigned);
        after.put("securityDepositVnd", securityDepositVnd);
        auditService.record(
                principal.userId(),
                lotId,
                "PARTNER_LOT_CREATED",
                "LOT",
                lotId,
                null,
                after,
                "Khởi tạo hồ sơ đối tác & bãi xe ở trạng thái PENDING chờ thẩm định 5 tiêu chí KYC"
        );

        return new CreatePartnerLotResponse(lotId, lotName, ownerId, ownerName, "PENDING", createdNewAccount, createdNewAccount);
    }

    @CacheEvict(cacheNames = CacheConfig.CACHE_PUBLIC_LOTS, allEntries = true)
    @Transactional
    public LotLocationResponse updatePartnerLotLocation(UUID lotId, UpdateLotLocationRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requirePartnerLotAccess(lotId, RoleName.OWNER);
        List<Map<String, Object>> rows = jdbcTemplate.queryForList(
                "SELECT address, latitude, longitude, location_source FROM lots WHERE id = ?",
                lotId
        );
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy bãi xe");
        }
        Map<String, Object> before = rows.getFirst();
        double nextLat = request.latitude();
        double nextLng = request.longitude();
        String nextSource = ControlCredentialSupport.normalizeOptionalEnum(
                request.locationSource(),
                Set.of("GPS", "COORDINATE", "GOOGLE_MAPS"),
                "COORDINATE",
                "Nguồn định vị bãi xe"
        );
        String nextAddress = (request.address() == null || request.address().isBlank())
                ? String.format(java.util.Locale.US, "Tọa độ Google Maps (%.6f, %.6f)", nextLat, nextLng)
                : request.address().trim();
        String reason = (request.reason() == null || request.reason().isBlank())
                ? "Cập nhật địa chỉ và tọa độ định vị Google Maps của bãi xe"
                : request.reason().trim();

        java.time.Instant updatedAt = java.time.Instant.now();
        jdbcTemplate.update(
                "UPDATE lots SET address = ?, latitude = ?, longitude = ?, location_source = ?, location_updated_at = ? WHERE id = ?",
                nextAddress, nextLat, nextLng, nextSource, java.sql.Timestamp.from(updatedAt), lotId
        );

        auditService.record(
                principal.userId(),
                lotId,
                "LOT_LOCATION_UPDATED",
                "LOT",
                lotId,
                Map.of(
                        "address", String.valueOf(before.get("address")),
                        "latitude", ((Number) before.get("latitude")).doubleValue(),
                        "longitude", ((Number) before.get("longitude")).doubleValue(),
                        "locationSource", String.valueOf(before.get("location_source"))
                ),
                Map.of(
                        "address", nextAddress,
                        "latitude", nextLat,
                        "longitude", nextLng,
                        "locationSource", nextSource
                ),
                reason
        );
        return new LotLocationResponse(lotId, nextAddress, nextLat, nextLng, nextSource, updatedAt);
    }
}
