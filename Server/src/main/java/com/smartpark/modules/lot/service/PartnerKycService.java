package com.smartpark.modules.lot.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.config.CacheConfig;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.lot.dto.request.ReviewPartnerKycRequest;
import com.smartpark.modules.lot.dto.response.PartnerKycProfileResponse;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Domain service chuyên trách Thẩm định hồ sơ pháp lý & thực địa bãi xe (Zero-Trust Partner KYC).
 * Đảm bảo bãi xe chỉ được kích hoạt ACTIVE sau khi SYS_ADMIN xác nhận đủ 5/5 tiêu chí pháp lý & thực địa.
 */
@Service
public class PartnerKycService {

    private final JdbcTemplate jdbcTemplate;
    private final TenantAuthorizationService tenantAuthorizationService;
    private final AuditService auditService;

    public PartnerKycService(JdbcTemplate jdbcTemplate,
                             TenantAuthorizationService tenantAuthorizationService,
                             AuditService auditService) {
        this.jdbcTemplate = jdbcTemplate;
        this.tenantAuthorizationService = tenantAuthorizationService;
        this.auditService = auditService;
    }

    @Transactional(readOnly = true)
    public PartnerKycProfileResponse getPartnerKycProfile(UUID lotId) {
        tenantAuthorizationService.requireControlRole(RoleName.SYS_ADMIN, RoleName.SYS_SUPPORT, RoleName.SYS_ACCOUNTANT);
        return loadProfileByLotId(lotId);
    }

    @CacheEvict(cacheNames = CacheConfig.CACHE_PUBLIC_LOTS, allEntries = true)
    @Transactional
    public PartnerKycProfileResponse reviewPartnerKyc(UUID lotId, ReviewPartnerKycRequest request) {
        SmartParkPrincipal principal = tenantAuthorizationService.requireControlRole(RoleName.SYS_ADMIN);
        if (request == null || request.decision() == null || request.decision().isBlank()) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Vui lòng chọn quyết định thẩm định KYC (APPROVED hoặc REJECTED)");
        }
        String decision = request.decision().trim().toUpperCase(Locale.ROOT);
        if (!Set.of("APPROVED", "REJECTED").contains(decision)) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Quyết định thẩm định KYC chỉ chấp nhận APPROVED hoặc REJECTED");
        }
        String notes = request.reviewNotes() == null ? "" : request.reviewNotes().trim();
        if (notes.length() < 10) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Biên bản / ghi chú thẩm định phải có tối thiểu 10 ký tự");
        }

        PartnerKycProfileResponse current = loadProfileByLotId(lotId);

        if ("APPROVED".equals(decision)) {
            // 1. Validate legal dossier completeness in DB
            if (current.nationalIdNumber() == null || !current.nationalIdNumber().matches("^\\d{12}$")) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Không thể duyệt: Hồ sơ thiếu số CCCD 12 chữ số hợp lệ của chủ bãi");
            }
            if (current.sitePermitRef() == null || current.sitePermitRef().isBlank() || "CHUA_BO_SUNG".equals(current.sitePermitRef())) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Không thể duyệt: Hồ sơ chưa có mã giấy phép trông giữ xe hoặc hợp đồng mặt bằng");
            }
            if (current.bankAccountNumber() == null || current.bankAccountNumber().isBlank() || "CHUA_BO_SUNG".equals(current.bankAccountNumber())) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Không thể duyệt: Hồ sơ chưa có tài khoản ngân hàng chính chủ để định danh pháp lý");
            }
            if (current.contractNumber() == null || current.contractNumber().isBlank() || "CHUA_BO_SUNG".equals(current.contractNumber())) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Không thể duyệt: Hồ sơ chưa có số Hợp đồng cam kết trách nhiệm bảo quản xe");
            }
            if (!current.liabilityPledgeSigned()) {
                throw new ApiException(ErrorCode.VALIDATION_ERROR, "Không thể duyệt: Chủ bãi chưa ký Cam kết trách nhiệm pháp lý & đền bù mất xe");
            }

            // 2. Enforce strict 5/5 verification checklist server-side
            if (!request.identityVerified()
                    || !request.sitePermitVerified()
                    || !request.fieldInspectionDone()
                    || !request.bankOwnerMatched()
                    || !request.liabilityContractSigned()) {
                throw new ApiException(
                        ErrorCode.VALIDATION_ERROR,
                        "Phải xác nhận hoàn tất đủ cả 5/5 tiêu chí thẩm định pháp lý & thực địa trước khi kích hoạt bãi xe"
                );
            }

            // 3. Reject if same CCCD belongs to another suspended/fraudulent owner
            Integer suspendedByCccd = jdbcTemplate.queryForObject(
                    """
                    SELECT COUNT(*)
                    FROM partner_kyc_profiles pk
                    JOIN lots l ON l.id = pk.lot_id
                    WHERE pk.national_id_number = ? AND pk.lot_id <> ? AND l.status = 'SUSPENDED'
                    """,
                    Integer.class,
                    current.nationalIdNumber(),
                    lotId
            );
            if (suspendedByCccd != null && suspendedByCccd > 0) {
                throw new ApiException(
                        ErrorCode.FORBIDDEN,
                        "CẢNH BÁO AN NINH: Số CCCD này đang liên kết với một bãi xe bị tạm ngưng vi phạm. Không được phép phê duyệt!"
                );
            }
        }

        Instant now = Instant.now();
        jdbcTemplate.update(
                """
                UPDATE partner_kyc_profiles
                SET kyc_status = ?,
                    check_identity_verified = ?,
                    check_site_permit_verified = ?,
                    check_field_inspection_done = ?,
                    check_bank_owner_matched = ?,
                    check_liability_contract_signed = ?,
                    reviewed_by = ?,
                    reviewed_at = ?,
                    review_notes = ?,
                    updated_at = ?
                WHERE lot_id = ?
                """,
                decision,
                request.identityVerified(),
                request.sitePermitVerified(),
                request.fieldInspectionDone(),
                request.bankOwnerMatched(),
                request.liabilityContractSigned(),
                principal.userId(),
                Timestamp.from(now),
                notes,
                Timestamp.from(now),
                lotId
        );

        String targetLotStatus = "APPROVED".equals(decision) ? "ACTIVE" : "SUSPENDED";
        jdbcTemplate.update("UPDATE lots SET status = ? WHERE id = ?", targetLotStatus, lotId);

        Map<String, Object> before = Map.of(
                "kycStatus", current.kycStatus(),
                "lotStatus", current.lotStatus()
        );
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("kycStatus", decision);
        after.put("lotStatus", targetLotStatus);
        after.put("checkIdentityVerified", request.identityVerified());
        after.put("checkSitePermitVerified", request.sitePermitVerified());
        after.put("checkFieldInspectionDone", request.fieldInspectionDone());
        after.put("checkBankOwnerMatched", request.bankOwnerMatched());
        after.put("checkLiabilityContractSigned", request.liabilityContractSigned());

        auditService.record(
                principal.userId(),
                lotId,
                "APPROVED".equals(decision) ? "PARTNER_KYC_APPROVED" : "PARTNER_KYC_REJECTED",
                "PARTNER_KYC",
                current.id(),
                before,
                after,
                notes
        );

        return loadProfileByLotId(lotId);
    }

    private PartnerKycProfileResponse loadProfileByLotId(UUID lotId) {
        List<PartnerKycProfileResponse> rows = jdbcTemplate.query(
                """
                SELECT pk.id, pk.lot_id, l.name AS lot_name, l.status AS lot_status,
                       l.address, l.latitude, l.longitude, l.location_source,
                       pk.owner_user_id, u.full_name AS owner_full_name, u.email AS owner_email, u.phone AS owner_phone,
                       pk.national_id_number, pk.business_license_no, pk.site_permit_ref,
                       pk.bank_name, pk.bank_account_number, pk.bank_account_holder,
                       pk.contract_number, pk.security_deposit_vnd, pk.liability_pledge_signed,
                       pk.evidence_notes, pk.kyc_status,
                       pk.check_identity_verified, pk.check_site_permit_verified, pk.check_field_inspection_done,
                       pk.check_bank_owner_matched, pk.check_liability_contract_signed,
                       ru.full_name AS reviewed_by_name, pk.reviewed_at, pk.review_notes, pk.created_at
                FROM partner_kyc_profiles pk
                JOIN lots l ON l.id = pk.lot_id
                JOIN users u ON u.id = pk.owner_user_id
                LEFT JOIN users ru ON ru.id = pk.reviewed_by
                WHERE pk.lot_id = ?
                LIMIT 1
                """,
                (rs, rowNum) -> {
                    Timestamp reviewedTs = rs.getTimestamp("reviewed_at");
                    return new PartnerKycProfileResponse(
                            (UUID) rs.getObject("id"),
                            (UUID) rs.getObject("lot_id"),
                            rs.getString("lot_name"),
                            rs.getString("lot_status"),
                            rs.getString("address"),
                            rs.getDouble("latitude"),
                            rs.getDouble("longitude"),
                            rs.getString("location_source"),
                            (UUID) rs.getObject("owner_user_id"),
                            rs.getString("owner_full_name"),
                            rs.getString("owner_email"),
                            rs.getString("owner_phone"),
                            rs.getString("national_id_number"),
                            rs.getString("business_license_no"),
                            rs.getString("site_permit_ref"),
                            rs.getString("bank_name"),
                            rs.getString("bank_account_number"),
                            rs.getString("bank_account_holder"),
                            rs.getString("contract_number"),
                            rs.getLong("security_deposit_vnd"),
                            rs.getBoolean("liability_pledge_signed"),
                            rs.getString("evidence_notes"),
                            rs.getString("kyc_status"),
                            rs.getBoolean("check_identity_verified"),
                            rs.getBoolean("check_site_permit_verified"),
                            rs.getBoolean("check_field_inspection_done"),
                            rs.getBoolean("check_bank_owner_matched"),
                            rs.getBoolean("check_liability_contract_signed"),
                            rs.getString("reviewed_by_name"),
                            reviewedTs != null ? reviewedTs.toInstant() : null,
                            rs.getString("review_notes"),
                            rs.getTimestamp("created_at").toInstant()
                    );
                },
                lotId
        );
        if (rows.isEmpty()) {
            throw new ApiException(ErrorCode.NOT_FOUND, "Không tìm thấy hồ sơ xác minh pháp lý KYC của bãi xe này");
        }
        return rows.getFirst();
    }
}
