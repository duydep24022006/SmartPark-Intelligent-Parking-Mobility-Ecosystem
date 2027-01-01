package com.smartpark.modules.parking.service;

import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.parking.repository.GateEvidenceRepository;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import java.time.Clock;

@Configuration(proxyBeanMethods=false)
public class PartnerHandoverConfiguration {
    @Bean PartnerHandoverSnapshotService partnerHandoverSnapshotService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,GateEvidenceRepository evidence,Clock clock) {
        return new PartnerHandoverSnapshotService(jdbc,manager,auth,evidence,clock);
    }
}
