package com.smartpark.modules.parking.service;

import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import java.time.Clock;

@Configuration(proxyBeanMethods=false)
public class PartnerTariffConfiguration {
    @Bean ParkingTariffCatalog parkingTariffCatalog(JdbcTemplate jdbc){return new ParkingTariffCatalog(jdbc);}
    @Bean ParkingTariffQuoteService parkingTariffQuoteService(ParkingTariffCatalog catalog){return new ParkingTariffQuoteService(catalog);}
    @Bean ParkingTariffPublicationService parkingTariffPublicationService(JdbcTemplate jdbc,PlatformTransactionManager manager,
            TenantAuthorizationService auth,AuditService audit,Clock clock){
        return new ParkingTariffPublicationService(jdbc,manager,auth,audit,clock);
    }
}