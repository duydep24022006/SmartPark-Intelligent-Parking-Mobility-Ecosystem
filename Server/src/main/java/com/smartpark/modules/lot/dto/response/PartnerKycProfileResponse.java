package com.smartpark.modules.lot.dto.response;

import java.time.Instant;
import java.util.UUID;

/**
 * Response DTO hồ sơ xác minh pháp lý & thẩm định 5 tiêu chí của bãi xe đối tác.
 */
public record PartnerKycProfileResponse(
        UUID id,
        UUID lotId,
        String lotName,
        String lotStatus,
        String address,
        double latitude,
        double longitude,
        String locationSource,
        UUID ownerUserId,
        String ownerFullName,
        String ownerEmail,
        String ownerPhone,
        String nationalIdNumber,
        String businessLicenseNo,
        String sitePermitRef,
        String bankName,
        String bankAccountNumber,
        String bankAccountHolder,
        String contractNumber,
        long securityDepositVnd,
        boolean liabilityPledgeSigned,
        String evidenceNotes,
        String kycStatus,
        boolean checkIdentityVerified,
        boolean checkSitePermitVerified,
        boolean checkFieldInspectionDone,
        boolean checkBankOwnerMatched,
        boolean checkLiabilityContractSigned,
        String reviewedByName,
        Instant reviewedAt,
        String reviewNotes,
        Instant createdAt
) {}
