package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.RoleName;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.dto.response.WalkInBaseEstimateDto;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;

@Service
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public final class WalkInExitEstimateService {
    private final TenantAuthorizationService auth;
    private final GateEvidenceRepository evidence;
    private final WalkInPricingService pricing;
    private final Clock clock;
    private final TransactionTemplate read;

    public WalkInExitEstimateService(TenantAuthorizationService auth, GateEvidenceRepository evidence,
            WalkInPricingService pricing, Clock clock, PlatformTransactionManager manager) {
        this.auth=auth;this.evidence=evidence;this.pricing=pricing;this.clock=clock;
        read=new TransactionTemplate(manager);
        read.setReadOnly(true);
        read.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        read.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    }

    public WalkInBaseEstimateDto preview(UUID lot,UUID session) {
        var actor=auth.requirePartnerLotAccess(lot,RoleName.OWNER,RoleName.MANAGER,RoleName.GUARD);
        return read.execute(st->{
            if(!evidence.liveAccess(actor,lot,clock.instant()))throw new ApiException(ErrorCode.FORBIDDEN);
            // Exact pending ordinary session and historical tariff are checked in
            // this same read snapshot. No physical gate/capability assertion or payment.
            var base=pricing.previewInReadSnapshot(lot,session);
            Instant expires=base.quoteAt().plusSeconds(300);
            Instant now=clock.instant();
            if(now.isBefore(base.quoteAt())||!now.isBefore(expires))throw new ApiException(ErrorCode.VERSION_CONFLICT);
            return new WalkInBaseEstimateDto(base.sessionId(),base.lotId(),base.vehicleType(),base.tariffId(),
                    base.tariffVersion(),base.entryAt(),base.quoteAt(),expires,base.blockMinutes(),
                    base.blockPriceVnd(),base.baseAmountVnd(),"BASE_ONLY",base.pricingStatus(),null,false,false);
        });
    }
}
