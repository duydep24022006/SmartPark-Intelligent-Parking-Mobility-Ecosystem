package com.smartpark.modules.payment.dto.common;

public record TopupDenominationConfig(
        long pay,
        long main,
        long bonus,
        int points,
        String label,
        boolean active
) {}
