package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.Size;

public record RevokeSessionRequest(
        @Size(max = 500, message = "Lý do thu hồi phiên tối đa 500 ký tự")
        String reason
) {}
