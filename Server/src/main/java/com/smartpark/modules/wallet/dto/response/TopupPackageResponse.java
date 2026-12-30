package com.smartpark.modules.wallet.dto.response;

import java.util.UUID;

public record TopupPackageResponse(UUID packageId, long amount, long bonusAmount) {}
