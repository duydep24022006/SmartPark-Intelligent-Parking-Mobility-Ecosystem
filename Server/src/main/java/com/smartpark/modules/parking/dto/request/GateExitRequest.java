package com.smartpark.modules.parking.dto.request;

public record GateExitRequest(
        String exitPlate,
        String qrToken,
        String manualOverrideReason
) {}
