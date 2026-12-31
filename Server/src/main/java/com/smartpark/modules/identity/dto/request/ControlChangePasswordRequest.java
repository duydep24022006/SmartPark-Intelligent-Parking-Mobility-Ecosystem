package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ControlChangePasswordRequest(
        @NotBlank @Size(max=72) String currentPassword,
        @NotBlank @Size(min=12,max=72) String newPassword
) {}
