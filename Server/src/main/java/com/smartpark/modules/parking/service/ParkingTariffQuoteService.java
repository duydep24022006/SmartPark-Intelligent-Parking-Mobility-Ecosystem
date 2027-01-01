package com.smartpark.modules.parking.service;

import com.smartpark.common.domain.VehicleType;

import java.time.Instant;
import java.util.Objects;
import java.util.UUID;
import static com.smartpark.modules.parking.TariffNumericLimits.MAX_SAFE_VND;

/**
 * Read-only preview for an explicitly configured, whole-day elapsed-block rule.
 * ELAPSED_BLOCK is the canonical first supported rule_type for future publication;
 * V004/SRS do not define existing rule_type constants or cross-rule precedence.
 * Unsupported configurations are rejected, never approximated or charged.
 */
public final class ParkingTariffQuoteService {
    public static final String ELAPSED_BLOCK="ELAPSED_BLOCK";
    private static final int ALL_DAYS=127;
    private final ParkingTariffCatalog catalog;
    public ParkingTariffQuoteService(ParkingTariffCatalog catalog){this.catalog=Objects.requireNonNull(catalog);}

    public record Quote(ParkingTariffCatalog.Version tariff,Instant entryAt,Instant exitAt,long amountVnd) {}
    public enum Failure { MISSING_RULE, AMBIGUOUS_RULE, UNSUPPORTED_RULE, UNSUPPORTED_FREE_OR_CAP, UNSAFE_AMOUNT }
    public static final class QuoteUnavailable extends RuntimeException {
        private final Failure failure;
        QuoteUnavailable(Failure failure){super("Tariff quote unavailable: "+failure);this.failure=failure;}
        public Failure failure(){return failure;}
    }

    /** Preview only: no session, reservation, price publication, payment or ledger mutation. */
    public Quote quote(UUID lotId,VehicleType vehicleType,Instant entryAt,Instant exitAt) {
        ParkingTariffCatalog.requireMicrosecond(entryAt);ParkingTariffCatalog.requireMicrosecond(exitAt);
        if(exitAt.isBefore(entryAt))throw new IllegalArgumentException("Exit precedes entry");
        var snapshot=catalog.resolveWithRules(lotId,vehicleType,entryAt);
        return preview(snapshot.version(),snapshot.rules(),entryAt,exitAt);
    }

    public Quote preview(ParkingTariffCatalog.Version version,java.util.List<ParkingTariffCatalog.Rule> rules,Instant entryAt,Instant exitAt) {
        ParkingTariffCatalog.requireMicrosecond(entryAt);ParkingTariffCatalog.requireMicrosecond(exitAt);
        if(exitAt.isBefore(entryAt))throw new IllegalArgumentException("Exit precedes entry");
        var rule=supportedRule(version,rules);
        long amount=ParkingElapsedBlockQuote.calculate(entryAt,exitAt,rule.blockMinutes(),rule.priceVnd());
        if(amount>MAX_SAFE_VND)throw new QuoteUnavailable(Failure.UNSAFE_AMOUNT);
        return new Quote(version,entryAt,exitAt,amount);
    }

    public ParkingTariffCatalog.Rule supportedRule(ParkingTariffCatalog.Version version,java.util.List<ParkingTariffCatalog.Rule> rules) {
        // Grace/deductible free time and cap windows need a separately approved definition.
        if(version.freeMinutes()!=0||version.dailyCap()!=null)throw new QuoteUnavailable(Failure.UNSUPPORTED_FREE_OR_CAP);
        if(rules.isEmpty())throw new QuoteUnavailable(Failure.MISSING_RULE);
        if(rules.size()!=1)throw new QuoteUnavailable(Failure.AMBIGUOUS_RULE);
        var rule=rules.getFirst();
        if(!ELAPSED_BLOCK.equals(rule.type())||rule.dayMask()!=ALL_DAYS||
                rule.startTime()!=null||rule.endTime()!=null||rule.holidayDate()!=null||
                rule.priority()!=0||rule.blockMinutes()==null||rule.blockMinutes()<=0||rule.priceVnd()<0)
            throw new QuoteUnavailable(Failure.UNSUPPORTED_RULE);
        if(rule.priceVnd()>MAX_SAFE_VND)throw new QuoteUnavailable(Failure.UNSAFE_AMOUNT);
        return rule;
    }
}