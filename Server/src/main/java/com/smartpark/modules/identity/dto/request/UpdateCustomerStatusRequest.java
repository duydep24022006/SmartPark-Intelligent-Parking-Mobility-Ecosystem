package com.smartpark.modules.identity.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdateCustomerStatusRequest(
        @NotBlank(message = "Trạng thái khách hàng không được để trống")
        @Size(max = 30, message = "Trạng thái khách hàng tối đa 30 ký tự")
        String status,
        @Size(max = 500, message = "Lý do cập nhật tối đa 500 ký tự")
        String reason
) {}
