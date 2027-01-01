package com.smartpark.common.domain;

/** Only legacy prices may use existing payment/exit paths. Booked settlement requires dedicated exit authority. */
public enum ParkingPricingStatus {
    LEGACY, PENDING_CALCULATION, FINALIZED;
    public static boolean permitsExistingPayment(Object status){
        return LEGACY.name().equals(status);
    }
}