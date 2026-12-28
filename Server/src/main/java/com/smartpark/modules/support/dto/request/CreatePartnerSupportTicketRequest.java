package com.smartpark.modules.support.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreatePartnerSupportTicketRequest(
        @NotBlank(message = "Tiêu đề hỗ trợ không được để trống")
        @Size(max = 200, message = "Tiêu đề hỗ trợ tối đa 200 ký tự")
        String subject,
        @NotBlank(message = "Nội dung hỗ trợ không được để trống")
        @Size(max = 2000, message = "Nội dung hỗ trợ tối đa 2000 ký tự")
        String message
) {}
