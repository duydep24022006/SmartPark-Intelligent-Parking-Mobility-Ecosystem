package com.smartpark.modules.parking;

/** Integer VND values exposed as JSON numbers must round-trip exactly in browser clients. */
public final class TariffNumericLimits {
    public static final long MAX_SAFE_VND = 9_007_199_254_740_991L;

    private TariffNumericLimits() {}
}
