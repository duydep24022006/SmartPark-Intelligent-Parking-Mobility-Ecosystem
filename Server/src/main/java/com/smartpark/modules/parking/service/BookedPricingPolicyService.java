package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** Internal owner/manager affirmation, not a capability or entitlement switch.
 * PLAIN_TARIFF_ONLY asserts no external/unmodeled pricing benefits for the lot.
 * Actual existing modeled rights remain valid and are checked separately.
 * No controller/bean, no default opt-in or runtime charging authority.
 */
public final class BookedPricingPolicyService {
    public enum Policy { UNKNOWN, PLAIN_TARIFF_ONLY }
    public record Configuration(Policy policy,long version,UUID actor,Instant affirmedAt){}
    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final TenantAuthorizationService auth;
    private final AuditService audit;
    private final Clock clock;
    public BookedPricingPolicyService(JdbcTemplate jdbc,PlatformTransactionManager manager,TenantAuthorizationService auth,AuditService audit,Clock clock){
        this.jdbc=Objects.requireNonNull(jdbc);this.tx=new TransactionTemplate(Objects.requireNonNull(manager));
        this.auth=Objects.requireNonNull(auth);this.audit=Objects.requireNonNull(audit);this.clock=Objects.requireNonNull(clock);
    }
    public Configuration set(UUID lot,Policy target,long expectedVersion,String reason){
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER);
        if(target==null||expectedVersion<0||reason==null||reason.trim().length()<5||reason.trim().length()>300)
            throw new ApiException(ErrorCode.VALIDATION_ERROR);
        return tx.execute(status->{
            var rows=jdbc.query("SELECT booked_pricing_policy,booked_pricing_policy_version FROM lots WHERE id=? FOR NO KEY UPDATE",
                    (rs,n)->Map.entry(Policy.valueOf(rs.getString(1)),rs.getLong(2)),lot);
            if(rows.size()!=1)throw new ApiException(ErrorCode.NOT_FOUND);
            var previous=rows.getFirst();if(previous.getValue()!=expectedVersion)throw new ApiException(ErrorCode.VERSION_CONFLICT);
            if(expectedVersion==Long.MAX_VALUE)throw new ApiException(ErrorCode.VERSION_CONFLICT);
            long next=expectedVersion+1;Instant at=clock.instant().truncatedTo(ChronoUnit.MICROS);
            jdbc.update("UPDATE lots SET booked_pricing_policy=?,booked_pricing_policy_version=?,booked_pricing_policy_actor=?,booked_pricing_policy_at=? WHERE id=?",
                    target.name(),next,actor.userId(),Timestamp.from(at),lot);
            audit.record(actor.userId(),lot,"BOOKED_PRICING_POLICY_CONFIRMED","LOT",lot,
                    Map.of("policy",previous.getKey().name(),"version",expectedVersion),Map.of("policy",target.name(),"version",next),reason.trim());
            return new Configuration(target,next,actor.userId(),at);
        });
    }
}