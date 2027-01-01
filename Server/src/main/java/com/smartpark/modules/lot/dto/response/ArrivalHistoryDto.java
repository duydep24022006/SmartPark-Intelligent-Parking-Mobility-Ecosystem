package com.smartpark.modules.lot.dto.response;

/** Coarse aggregate only. Never exposes individual records or counts. */
public record ArrivalHistoryDto(Status status, CountBand countBand) {
    public enum Status { INSUFFICIENT_DATA, RECORDED }
    public enum CountBand { FROM_10_TO_24, FROM_25_TO_49, AT_LEAST_50 }
}
