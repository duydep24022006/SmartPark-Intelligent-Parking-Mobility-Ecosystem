package com.smartpark.modules.residential.dto.request;

public record CreateResidentRequest(
        String roomCode,
        String residentName,
        String plate,
        String vehicleType,
        long monthlyFee
) {}
