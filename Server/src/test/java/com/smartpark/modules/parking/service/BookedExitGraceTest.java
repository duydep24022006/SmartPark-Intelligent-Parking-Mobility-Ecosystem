package com.smartpark.modules.parking.service;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import static org.assertj.core.api.Assertions.*;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

class BookedExitGraceTest {
    private static final Instant PAID=Instant.parse("2026-12-30T02:00:00Z");
    @Test void exactGraceBoundaryAndOnlyLateIncrement(){
        var until=PAID.plusSeconds(600);
        assertThat(BookedExitGrace.difference(PAID,10,until,2500,3750)).isEqualTo(new BookedExitGrace.Difference(until,true,0));
        assertThat(BookedExitGrace.difference(PAID,10,until.plusNanos(1000),2500,3750)).isEqualTo(new BookedExitGrace.Difference(until,false,1250));
        assertThat(BookedExitGrace.difference(PAID,10,until.plusSeconds(30),3750,5000).additionalBaseVnd()).isEqualTo(1250);
    }
    @Test void perLotGraceAndZeroAreExplicit(){
        assertThat(BookedExitGrace.difference(PAID,20,PAID.plusSeconds(601),0,1000).additionalBaseVnd()).isZero();
        assertThat(BookedExitGrace.difference(PAID,0,PAID,0,1000).withinGrace()).isTrue();
        assertThat(BookedExitGrace.difference(PAID,0,PAID.plusNanos(1000),0,1000).additionalBaseVnd()).isEqualTo(1000);
        assertThat(BookedExitGrace.difference(PAID,10,PAID.plusSeconds(601),1000,500).additionalBaseVnd()).isZero();
        assertThat(BookedExitGrace.difference(PAID,10,PAID.plusSeconds(601),0,0).additionalBaseVnd()).isZero();
    }
    @Test void rejectsUnsafeAmountsAndInvalidTime(){
        assertThat(BookedExitGrace.difference(PAID,0,PAID.plusSeconds(1),0,MAX_SAFE_VND).additionalBaseVnd()).isEqualTo(MAX_SAFE_VND);
        assertThatThrownBy(()->BookedExitGrace.difference(PAID,10,PAID.plusSeconds(1),0,MAX_SAFE_VND+1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->BookedExitGrace.difference(PAID,10,PAID.minusNanos(1000),0,0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->BookedExitGrace.difference(PAID,-1,PAID,0,0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->BookedExitGrace.difference(PAID,10,PAID.plusNanos(1),0,0)).isInstanceOf(IllegalArgumentException.class);
    }
}