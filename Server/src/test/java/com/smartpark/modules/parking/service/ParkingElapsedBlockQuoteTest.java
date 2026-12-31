package com.smartpark.modules.parking.service;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import static org.assertj.core.api.Assertions.*;

class ParkingElapsedBlockQuoteTest {
    private final Instant in=Instant.parse("2026-12-30T00:00:00Z");

    @Test void exactBoundaryAndFractionRoundUpWithoutMoneyRounding(){
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(1800),30,1234)).isEqualTo(1234);
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(1800).plusNanos(1),30,1234)).isEqualTo(2468);
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusNanos(1),30,1234)).isEqualTo(1234);
        assertThat(ParkingElapsedBlockQuote.calculate(in,in,30,1234)).isZero();
    }
    @Test void explicitZeroRateAndDifferentConfiguredRates(){
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(3600),30,0)).isZero();
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(3600),30,2000)).isEqualTo(4000);
        assertThat(ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(3600),60,9000)).isEqualTo(9000);
    }
    @Test void rejectInvalidInputsAndOverflow(){
        assertThatThrownBy(()->ParkingElapsedBlockQuote.calculate(in,in.minusSeconds(1),30,1000)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->ParkingElapsedBlockQuote.calculate(in,in,0,1000)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->ParkingElapsedBlockQuote.calculate(in,in,30,-1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->ParkingElapsedBlockQuote.calculate(in,in.plusSeconds(120),1,Long.MAX_VALUE)).isInstanceOf(ArithmeticException.class);
    }
}