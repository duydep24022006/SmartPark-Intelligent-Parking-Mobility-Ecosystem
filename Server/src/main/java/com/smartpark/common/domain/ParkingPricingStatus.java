package com.smartpark.common.domain;

/** Legacy prices and deliberately finalized prices may use the existing payment state machine. */
public enum ParkingPricingStatus {
    LEGACY, PENDING_CALCULATION, FINALIZED;
    public static boolean permitsExistingPayment(Object status){
        return LEGACY.name().equals(status)||FINALIZED.name().equals(status);
    }
}