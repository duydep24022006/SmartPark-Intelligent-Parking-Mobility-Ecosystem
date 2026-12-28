package com.smartpark.modules.parking.dto.request;

public record GatePayRequest(
        String exitPlate,
        String qrToken,
        String manualOverrideReason
) {}
