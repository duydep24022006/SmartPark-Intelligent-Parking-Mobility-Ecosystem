package com.smartpark.modules.parking.service;

import java.time.Instant;
import java.util.Objects;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/** Internal arithmetic for an already confirmed base-only prepayment.
 * No payment/cash/promotion/benefit eligibility is inferred from these inputs.
 * Repeated settlements must supply the cumulative confirmed base amount, not
 * the most recent installment. Grace is pinned at the confirmed payment.
 */
public final class BookedExitGrace {
    private BookedExitGrace() {}

    public record Difference(Instant graceUntil, boolean withinGrace, long additionalBaseVnd) {}

    public static Difference difference(Instant paidAt, int pinnedGraceMinutes, Instant exitAt,
                                        long cumulativePaidBaseVnd, long recomputedBaseVnd) {
        Objects.requireNonNull(paidAt);
        Objects.requireNonNull(exitAt);
        ParkingTariffCatalog.requireMicrosecond(paidAt);
        ParkingTariffCatalog.requireMicrosecond(exitAt);
        if (pinnedGraceMinutes < 0 || exitAt.isBefore(paidAt)
                || cumulativePaidBaseVnd < 0 || cumulativePaidBaseVnd > MAX_SAFE_VND
                || recomputedBaseVnd < 0 || recomputedBaseVnd > MAX_SAFE_VND)
            throw new IllegalArgumentException("Invalid confirmed base prepayment or exit time");
        Instant graceUntil = paidAt.plusSeconds(Math.multiplyExact((long) pinnedGraceMinutes, 60L));
        boolean within = !exitAt.isAfter(graceUntil);
        // Never charge a second full fee. A lower recomputation is not an
        // automatic refund; refunds belong to the separate financial policy.
        long difference = within ? 0 : Math.max(0, recomputedBaseVnd - cumulativePaidBaseVnd);
        return new Difference(graceUntil, within, difference);
    }
}