package com.smartpark.modules.parking.service;

import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository;
import com.smartpark.modules.identity.service.GoStrictEmailOtpPolicy;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import java.time.Clock;

/** Default off; no deployment until complete evidence, pricing and exit authority. */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(prefix="smartpark.parking.walk-in-entry",name="enabled",havingValue="true",matchIfMissing=false)
public class WalkInEntryConfiguration {
    @Bean WalkInEntryQrService walkInEntryQrService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,GoStrictEmailOtpPolicy strict,GoEmailOtpRepository otp,Clock clock){
        return new WalkInEntryQrService(jdbc,manager,auth,strict,otp,clock);
    }
    @Bean WalkInPricingService walkInPricingService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,ParkingTariffCatalog catalog,ParkingTariffQuoteService quotes,Clock clock){
        return new WalkInPricingService(jdbc,manager,auth,catalog,quotes,clock);
    }
    @Bean WalkInAdmissionService walkInAdmissionService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,WalkInPricingService pricing,
            AuditService audit,WalkInEntryQrService qr,GateEvidenceService evidence){
        return new WalkInAdmissionService(jdbc,manager,auth,pricing,audit,qr,evidence.preEntryClaims());
    }
}
