package com.smartpark.modules.wallet.dto.response;

import java.time.Instant;

/** Recorded account activity, not a reconciled spending statement. VND strings preserve exact amounts. */
public record GoStatisticsDto(String period, Instant from, Instant checkedAt,
                              long recordedEntries, long completedExits,
                              ReservationCounts reservations, WalletMovement wallet) {
    public record ReservationCounts(long pending, long confirmed, long checkedIn, long cancelled,
                                    long expired, long noShow) {}
    public record WalletMovement(String mainInVnd, String mainOutVnd, String bonusInVnd,
                                 String bonusOutVnd, String creditIncreaseVnd, String creditDecreaseVnd) {}
}
