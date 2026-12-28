package com.smartpark.modules.lot.dto.request;

public record CreatePartnerLotRequest(
        String lotName,
        String address,
        String ownerFullName,
        String ownerEmail,
        String ownerPhone,
        String lotType,
        String operatingMode,
        String environment,
        int motorbikeCapacity,
        int carCapacity
) {}
