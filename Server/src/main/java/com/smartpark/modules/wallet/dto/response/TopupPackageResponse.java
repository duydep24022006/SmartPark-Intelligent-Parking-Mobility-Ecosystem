package com.smartpark.modules.wallet.dto.response;

import java.util.List;
import java.util.UUID;

public record TopupPackageResponse(UUID packageId, long amount, long bonusAmount, List<String> eligibleProviders) {}
