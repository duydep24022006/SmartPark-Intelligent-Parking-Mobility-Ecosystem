package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreateControlStaffRequest(
        @NotBlank(message = "Họ tên nhân sự không được để trống")
        @Size(max = 150, message = "Họ tên nhân sự tối đa 150 ký tự")
        String fullName,
        @NotBlank(message = "Email nhân sự không được để trống")
        @Size(max = 254, message = "Email tối đa 254 ký tự")
        String email,
        @Size(max = 30, message = "Số điện thoại tối đa 30 ký tự")
        String phone,
        @NotBlank(message = "Vai trò không được để trống")
        @Size(max = 30, message = "Vai trò tối đa 30 ký tự")
        String role
) {}
