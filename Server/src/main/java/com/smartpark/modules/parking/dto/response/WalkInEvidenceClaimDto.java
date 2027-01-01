package com.smartpark.modules.parking.dto.response;

import java.time.Instant;
import java.util.UUID;

/** Private claim status; deliberately excludes plate, user, image key, URL and QR. */
public record WalkInEvidenceClaimDto(UUID claimId,Instant capturedAt,Instant expiresAt,State state) {
    public enum State { AWAITING_STORAGE, READY_FOR_CONFIRMATION, ATTACHED, EXPIRED }
}
