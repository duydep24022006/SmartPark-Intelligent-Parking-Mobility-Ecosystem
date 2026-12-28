package com.smartpark.modules.support.dto.request;

import jakarta.validation.constraints.Size;

public record UpdateDisputeRequest(
        @Size(max = 30, message = "Trạng thái phiếu tối đa 30 ký tự")
        String status,
        @Size(max = 2000, message = "Ghi chú xử lý tối đa 2000 ký tự")
        String resolutionNote
) {}
