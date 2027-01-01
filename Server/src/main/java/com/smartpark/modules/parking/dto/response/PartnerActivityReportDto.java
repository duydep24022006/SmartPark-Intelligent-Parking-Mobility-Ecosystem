package com.smartpark.modules.parking.dto.response;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** Recorded tenant activity, not physical sensor readings or settled revenue. */
public record PartnerActivityReportDto(UUID lotId, LocalDate from, LocalDate to, Instant asOf,
        List<Day> days, List<Vehicle> vehicles, Presence currentPresence, Capacity currentCapacity,
        List<Payment> parkingPaymentRecords, Long reconciledCashVnd, Long netRevenueVnd) {
    public record Day(LocalDate date, long entries, long exits) {}
    public record Vehicle(String type, long entries, long exits) {}
    public record Presence(long active, long awaitingPayment, long paidWaitingExit, long exception, long pendingPrice) {}
    public record Capacity(long total, long present, long held, long available, Instant observedAt) {}
    public record Payment(String channel, long count, String recordedAmountVnd) {}
}
