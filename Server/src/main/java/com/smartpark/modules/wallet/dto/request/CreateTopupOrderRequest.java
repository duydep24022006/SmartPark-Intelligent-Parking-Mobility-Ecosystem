package com.smartpark.modules.wallet.dto.request;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.util.UUID;

public record CreateTopupOrderRequest(@NotNull @Pattern(regexp = "VNPAY|MOMO") String provider, @NotNull UUID packageId) {}
