package com.smartpark.modules.support.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.UUID;

public record CreateDisputeRequest(
        @NotBlank(message = "SmartID khách hàng không được để trống")
        @Size(max = 40, message = "SmartID tối đa 40 ký tự")
        String smartId,
        UUID lotId,
        @NotBlank(message = "Tiêu đề phiếu hỗ trợ không được để trống")
        @Size(max = 200, message = "Tiêu đề phiếu hỗ trợ tối đa 200 ký tự")
        String subject,
        @Size(max = 2000, message = "Nội dung chi tiết tối đa 2000 ký tự")
        String message
) {}
