package com.smartpark.modules.identity.dto.response;

import java.util.UUID;

public record RevokeSessionResponse(
        UUID sessionId,
        boolean revoked
) {}
