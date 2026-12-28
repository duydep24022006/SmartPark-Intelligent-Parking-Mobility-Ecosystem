package com.smartpark.config;

import org.springframework.cache.CacheManager;
import org.springframework.cache.annotation.EnableCaching;
import org.springframework.cache.concurrent.ConcurrentMapCacheManager;
import org.springframework.cache.support.NoOpCacheManager;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

/**
 * Spring Cache configuration (PERF-BE-02).
 * Uses in-memory ConcurrentMapCacheManager for low-churn reference data (policies, public lot catalog)
 * in dev/prod and NoOpCacheManager under the 'test' profile so integration tests asserting direct DB mutations
 * never observe stale cache entries.
 */
@Configuration
@EnableCaching
public class CacheConfig {

    public static final String CACHE_PLATFORM_POLICIES = "platform_policies";
    public static final String CACHE_PUBLIC_LOTS = "public_lots";

    @Bean
    public CacheManager cacheManager(Environment environment) {
        boolean testProfile = environment.acceptsProfiles(Profiles.of("test"));
        boolean cacheEnabled = environment.getProperty("smartpark.cache.enabled", Boolean.class, true);
        if (testProfile || !cacheEnabled) {
            return new NoOpCacheManager();
        }
        return new ConcurrentMapCacheManager(CACHE_PLATFORM_POLICIES, CACHE_PUBLIC_LOTS);
    }
}
