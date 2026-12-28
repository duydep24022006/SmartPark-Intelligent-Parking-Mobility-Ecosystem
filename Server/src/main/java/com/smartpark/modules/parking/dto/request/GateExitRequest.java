package com.smartpark.modules.parking.dto.request;

import jakarta.validation.constraints.Size;

public record GateExitRequest(
        @Size(max = 30, message = "Biển số cổng ra tối đa 30 ký tự")
        String exitPlate,
        @Size(max = 128, message = "Mã QR xác thực tối đa 128 ký tự")
        String qrToken,
        @Size(max = 500, message = "Lý do xử lý ngoại lệ tối đa 500 ký tự")
        String manualOverrideReason
) {}
