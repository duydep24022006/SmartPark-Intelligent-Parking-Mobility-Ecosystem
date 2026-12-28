package com.smartpark.config;

import org.springframework.cache.Cache;
import org.springframework.cache.CacheManager;
import org.springframework.cache.annotation.EnableCaching;
import org.springframework.cache.support.AbstractValueAdaptingCache;
import org.springframework.cache.support.NoOpCacheManager;
import org.springframework.cache.support.SimpleCacheManager;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Spring Cache configuration (PERF-BE-02).
 * Provides bounded, short-TTL in-memory caches for low-churn reference data
 * (platform_policies: 30s, payment_config: 30s, public_lots: 10s)
 * and NoOpCacheManager under the 'test' profile so integration tests asserting direct DB mutations
 * never observe stale cache entries.
 */
@Configuration
@EnableCaching
public class CacheConfig {

    public static final String CACHE_PLATFORM_POLICIES = "platform_policies";
    public static final String CACHE_PAYMENT_CONFIG = "payment_config";
    public static final String CACHE_PUBLIC_LOTS = "public_lots";

    @Bean
    public CacheManager cacheManager(Environment environment) {
        boolean testProfile = environment.acceptsProfiles(Profiles.of("test"));
        boolean cacheEnabled = environment.getProperty("smartpark.cache.enabled", Boolean.class, true);
        if (testProfile || !cacheEnabled) {
            return new NoOpCacheManager();
        }
        SimpleCacheManager manager = new SimpleCacheManager();
        manager.setCaches(List.of(
                new TtlConcurrentMapCache(CACHE_PLATFORM_POLICIES, Duration.ofSeconds(30), 64),
                new TtlConcurrentMapCache(CACHE_PAYMENT_CONFIG, Duration.ofSeconds(30), 64),
                new TtlConcurrentMapCache(CACHE_PUBLIC_LOTS, Duration.ofSeconds(10), 128)
        ));
        return manager;
    }

    static final class TtlConcurrentMapCache extends AbstractValueAdaptingCache {

        private record Entry(Object value, long expiresAtNanos) {
            boolean isExpired(long nowNanos) {
                return nowNanos >= expiresAtNanos;
            }
        }

        private final String name;
        private final long ttlNanos;
        private final int maxEntries;
        private final ConcurrentHashMap<Object, Entry> store = new ConcurrentHashMap<>();

        TtlConcurrentMapCache(String name, Duration ttl, int maxEntries) {
            super(false);
            this.name = name;
            this.ttlNanos = ttl.toNanos();
            this.maxEntries = maxEntries;
        }

        @Override
        public String getName() {
            return name;
        }

        @Override
        public Object getNativeCache() {
            return store;
        }

        @Override
        protected Object lookup(Object key) {
            Entry entry = store.get(key);
            if (entry == null) {
                return null;
            }
            if (entry.isExpired(System.nanoTime())) {
                store.remove(key, entry);
                return null;
            }
            return entry.value();
        }

        @SuppressWarnings("unchecked")
        @Override
        public <T> T get(Object key, Callable<T> valueLoader) {
            Object existing = lookup(key);
            if (existing != null) {
                return (T) fromStoreValue(existing);
            }
            try {
                T loaded = valueLoader.call();
                put(key, loaded);
                return loaded;
            } catch (Exception ex) {
                throw new ValueRetrievalException(key, valueLoader, ex);
            }
        }

        @Override
        public void put(Object key, Object value) {
            if (value == null) {
                return;
            }
            long now = System.nanoTime();
            if (store.size() >= maxEntries) {
                store.entrySet().removeIf(e -> e.getValue().isExpired(now));
                if (store.size() >= maxEntries) {
                    store.clear();
                }
            }
            store.put(key, new Entry(toStoreValue(value), now + ttlNanos));
        }

        @Override
        public void evict(Object key) {
            store.remove(key);
        }

        @Override
        public void clear() {
            store.clear();
        }

        @Override
        public Cache.ValueWrapper putIfAbsent(Object key, Object value) {
            if (value == null) {
                return null;
            }
            long now = System.nanoTime();
            Entry existing = store.get(key);
            if (existing != null && !existing.isExpired(now)) {
                return toValueWrapper(existing.value());
            }
            put(key, value);
            return null;
        }
    }
}
