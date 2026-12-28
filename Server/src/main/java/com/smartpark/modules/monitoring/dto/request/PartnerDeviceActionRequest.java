package com.smartpark.modules.monitoring.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record PartnerDeviceActionRequest(
        @NotBlank(message = "Lệnh điều khiển thiết bị không được để trống")
        @Size(max = 40, message = "Lệnh điều khiển tối đa 40 ký tự")
        String action,
        @Size(max = 500, message = "Ghi chú lệnh thiết bị tối đa 500 ký tự")
        String reason
) {}
