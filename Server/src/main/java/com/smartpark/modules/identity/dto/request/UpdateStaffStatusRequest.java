package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateStaffStatusRequest(
        @NotBlank(message = "Trạng thái nhân sự không được để trống")
        @Size(max = 30, message = "Trạng thái nhân sự tối đa 30 ký tự")
        String status
) {}
