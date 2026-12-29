package com.smartpark.modules.lot.dto.request;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Size;

/**
 * Request DTO cập nhật địa chỉ và tọa độ định vị Google Maps của bãi xe (Partner OWNER).
 * Nếu không nhập địa chỉ chữ, hệ thống tự lưu địa chỉ định vị theo tọa độ Google Maps.
 */
public record UpdateLotLocationRequest(
        @Size(max = 300, message = "Địa chỉ bãi xe tối đa 300 ký tự")
        String address,
        @DecimalMin(value = "-90.0", message = "Vĩ độ phải nằm trong khoảng -90 đến 90")
        @DecimalMax(value = "90.0", message = "Vĩ độ phải nằm trong khoảng -90 đến 90")
        double latitude,
        @DecimalMin(value = "-180.0", message = "Kinh độ phải nằm trong khoảng -180 đến 180")
        @DecimalMax(value = "180.0", message = "Kinh độ phải nằm trong khoảng -180 đến 180")
        double longitude,
        @Size(max = 30, message = "Nguồn định vị tối đa 30 ký tự")
        String locationSource,
        @Size(max = 300, message = "Lý do cập nhật tối đa 300 ký tự")
        String reason
) {}
