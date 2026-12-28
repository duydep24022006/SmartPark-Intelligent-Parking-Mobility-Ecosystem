package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.Size;

public record UpdateControlStaffRequest(
        @Size(max = 30, message = "Trạng thái tối đa 30 ký tự")
        String status,
        @Size(max = 30, message = "Vai trò tối đa 30 ký tự")
        String role
) {}
