package com.smartpark.modules.wallet.dto.response;

import java.time.Instant;
import java.util.UUID;

public record TopupOrderResponse(UUID orderId, String status, long amount, long bonusAmount, Instant expiresAt,
                                 String checkoutUrl, String provider) {}
