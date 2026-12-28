package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateGoProfileRequest(
        @NotBlank(message = "Vui lòng nhập họ và tên")
        @Size(min = 2, max = 120, message = "Họ và tên phải từ 2 đến 120 ký tự")
        String fullName
) {
}
