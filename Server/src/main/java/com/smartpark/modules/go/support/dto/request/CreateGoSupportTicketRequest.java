package com.smartpark.modules.go.support.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.UUID;

public record CreateGoSupportTicketRequest(
        UUID lotId,
        UUID sessionId,
        @NotBlank(message = "Vui lòng nhập tiêu đề yêu cầu hỗ trợ")
        @Size(min = 5, max = 200, message = "Tiêu đề phải từ 5 đến 200 ký tự")
        String subject,
        @NotBlank(message = "Vui lòng nhập nội dung chi tiết cần hỗ trợ")
        @Size(min = 10, max = 2000, message = "Nội dung chi tiết phải từ 10 đến 2000 ký tự")
        String message
) {
}
