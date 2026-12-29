package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record UpdatePartnerStatusRequest(
        @NotBlank(message = "Trạng thái đối tác không được để trống")
        @Size(max = 30, message = "Trạng thái đối tác tối đa 30 ký tự")
        String status,
        @Size(max = 500, message = "Lý do cập nhật tối đa 500 ký tự")
        String reason
) {
}
