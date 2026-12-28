package com.smartpark.modules.residential.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreateResidentRequest(
        @NotBlank(message = "Mã căn hộ không được để trống")
        @Size(max = 30, message = "Mã căn hộ tối đa 30 ký tự")
        String roomCode,
        @NotBlank(message = "Tên cư dân không được để trống")
        @Size(max = 150, message = "Tên cư dân tối đa 150 ký tự")
        String residentName,
        @NotBlank(message = "Biển số xe cư dân không được để trống")
        @Size(max = 30, message = "Biển số xe tối đa 30 ký tự")
        String plate,
        @Size(max = 30, message = "Loại phương tiện tối đa 30 ký tự")
        String vehicleType,
        @Min(value = 0, message = "Phí gửi xe tháng không được âm")
        @Max(value = 100_000_000, message = "Phí gửi xe tháng tối đa 100.000.000đ")
        long monthlyFee
) {}
