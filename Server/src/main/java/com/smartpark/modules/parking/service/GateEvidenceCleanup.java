package com.smartpark.modules.parking.service;

import com.smartpark.common.api.ApiException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/** Bounded cleanup only while the service is awake; deployment approval is separate. */
@Configuration
@EnableScheduling
@ConditionalOnProperty(prefix="smartpark.gate-evidence",name={"enabled","cleanup-enabled"},havingValue="true")
public class GateEvidenceCleanup {
    private static final Logger LOG=LoggerFactory.getLogger(GateEvidenceCleanup.class);
    private final GateEvidenceService service;
    public GateEvidenceCleanup(GateEvidenceService service) { this.service=service; }

    @Scheduled(initialDelay=30_000,fixedDelay=300_000)
    public void run() {
        try {
            for(int n=0;n<10;n++) {
                // Alternate with fallback; preserve ten-object total cap and avoid starving either lane.
                boolean done=n%2==0?(service.cleanupOne()||service.cleanupPreEntryOne()):
                        (service.cleanupPreEntryOne()||service.cleanupOne());
                if(!done)break;
            }
        } catch (ApiException e) {
            LOG.warn("Gate evidence cleanup deferred; reservation retained");
        } catch (RuntimeException e) {
            LOG.warn("Gate evidence cleanup deferred; database transition not confirmed");
        }
    }
}
