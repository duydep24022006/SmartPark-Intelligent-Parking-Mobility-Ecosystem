package com.smartpark.modules.parking.dto.response;

import java.time.Instant;
import java.util.UUID;

/** Metadata only; deliberately excludes storage URL/key, digest and actor. */
public record GateEvidenceDto(UUID imageId, String direction, Instant capturedAt, Instant deleteAfter, String status) {}
