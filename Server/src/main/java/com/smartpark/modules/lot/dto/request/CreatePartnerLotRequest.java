package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreatePartnerLotRequest(
        @NotBlank(message = "Tên bãi xe không được để trống")
        @Size(max = 150, message = "Tên bãi xe tối đa 150 ký tự")
        String lotName,
        @Size(max = 300, message = "Địa chỉ bãi xe tối đa 300 ký tự")
        String address,
        @Size(max = 150, message = "Tên chủ bãi tối đa 150 ký tự")
        String ownerFullName,
        @NotBlank(message = "Email chủ bãi không được để trống")
        @Size(max = 254, message = "Email chủ bãi tối đa 254 ký tự")
        String ownerEmail,
        @Size(max = 30, message = "Số điện thoại chủ bãi tối đa 30 ký tự")
        String ownerPhone,
        @Size(max = 30, message = "Loại hình bãi tối đa 30 ký tự")
        String lotType,
        @Size(max = 30, message = "Chế độ vận hành tối đa 30 ký tự")
        String operatingMode,
        @Size(max = 30, message = "Môi trường bãi tối đa 30 ký tự")
        String environment,
        @Min(value = 0, message = "Sức chứa xe máy không được âm")
        @Max(value = 100_000, message = "Sức chứa xe máy tối đa 100.000 chỗ")
        int motorbikeCapacity,
        @Min(value = 0, message = "Sức chứa ô tô không được âm")
        @Max(value = 100_000, message = "Sức chứa ô tô tối đa 100.000 chỗ")
        int carCapacity
) {}
