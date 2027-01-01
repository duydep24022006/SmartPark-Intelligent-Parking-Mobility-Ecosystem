package com.smartpark.modules.parking.service;

import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import java.time.Clock;

/** Default-off until complete price/exit handling and truthful pending UI are integrated. */
@Configuration(proxyBeanMethods=false)
@ConditionalOnProperty(prefix="smartpark.parking.booked-entry",name="enabled",havingValue="true",matchIfMissing=false)
public class BookedEntryConfiguration {
    @Bean BookedEntryService bookedEntryService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,EntryQrService qr,ParkingTariffCatalog catalog,
            ParkingTariffQuoteService quotes,AuditService audit,Clock clock){
        return new BookedEntryService(jdbc,manager,auth,qr,catalog,quotes,audit,clock);
    }
}