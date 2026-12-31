package com.smartpark.modules.parking.service;

import java.time.Duration;
import java.time.Instant;
import java.util.Objects;

/**
 * Exact, pure elapsed-block primitive for SRS UC31/FR-M5-05. Inputs must already
 * describe one validated applicable pricing segment. No database rule_type
 * mapping, cap, holiday, free-time, cross-segment or cash rounding is assumed.
 */
public final class ParkingElapsedBlockQuote {
    private ParkingElapsedBlockQuote() {}

    public static long calculate(Instant segmentStart, Instant segmentEnd, int blockMinutes, long priceVnd) {
        Objects.requireNonNull(segmentStart);Objects.requireNonNull(segmentEnd);
        if(segmentEnd.isBefore(segmentStart)||blockMinutes<=0||priceVnd<0)
            throw new IllegalArgumentException("Invalid elapsed-block quote inputs");
        Duration duration=Duration.between(segmentStart,segmentEnd);
        long blockSeconds=Math.multiplyExact((long)blockMinutes,60L);
        long blocks=duration.getSeconds()/blockSeconds;
        if(duration.getSeconds()%blockSeconds!=0||duration.getNano()!=0)blocks=Math.addExact(blocks,1);
        return Math.multiplyExact(blocks,priceVnd);
    }
}