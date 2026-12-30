package com.smartpark.config;

import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.security.SecureRandom;
import java.util.HexFormat;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class StagingAccessFilterUnitTest {
    private static final String KEY = HexFormat.of().formatHex(new SecureRandom().generateSeed(32));

    private static MockEnvironment env(String... profiles) {
        MockEnvironment env = new MockEnvironment();
        env.setActiveProfiles(profiles);
        return env;
    }

    @Test
    void stagingConfigurationFailsClosed() {
        assertThatThrownBy(() -> new StagingAccessFilter(env("prod", "staging")))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new StagingAccessFilter(env("prod", "staging")
                .withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", "invalid")))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new StagingAccessFilter(env("prod", "staging", "dev")
                .withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", KEY)))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new StagingAccessFilter(env("staging")
                .withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", KEY)))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void stagingContextCannotStartWithoutConfiguredKey() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.setEnvironment(env("prod", "staging"));
            context.register(StagingAccessFilter.class);
            assertThatThrownBy(context::refresh).hasRootCauseInstanceOf(IllegalStateException.class);
        }
        try (var context = new AnnotationConfigApplicationContext()) {
            context.setEnvironment(env("prod", "staging").withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", KEY));
            context.register(StagingAccessFilter.class);
            context.refresh();
            assertThat(context.getBeansOfType(StagingAccessFilter.class)).hasSize(1);
        }
    }

    @Test
    void existingNonStagingProfilesDoNotRegisterPerimeter() {
        for (String profile : new String[]{"prod", "dev", "test"}) {
            try (var context = new AnnotationConfigApplicationContext()) {
                context.setEnvironment(env(profile));
                context.register(StagingAccessFilter.class);
                context.refresh();
                assertThat(context.getBeansOfType(StagingAccessFilter.class)).isEmpty();
            }
        }
    }

    @Test
    void directApplicationCallsAreDeniedAndTrustedHeaderPassesToExistingAuth() throws Exception {
        var filter = new StagingAccessFilter(env("prod", "staging")
                .withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", KEY));
        for (String path : new String[]{"/api/v1/public/lots", "/api/v1/auth/login",
                "/api/v1/me/dashboard", "/v3/api-docs", "/actuator/health/readiness", "/anything"}) {
            var req = new MockHttpServletRequest("GET", path);
            var response = new MockHttpServletResponse();
            var chain = new MockFilterChain();
            filter.doFilter(req, response, chain);
            assertThat(response.getStatus()).isEqualTo(403);
            assertThat(chain.getRequest()).isNull();
            assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        }
        var req = new MockHttpServletRequest("GET", "/api/v1/public/lots");
        req.addHeader(StagingAccessFilter.HEADER, KEY);
        var response = new MockHttpServletResponse();
        var chain = new MockFilterChain();
        filter.doFilter(req, response, chain);
        assertThat(chain.getRequest()).isSameAs(req);
        assertThat(response.getStatus()).isEqualTo(200);
    }

    @Test
    void healthExceptionIsOnlyExactAnonymousGetAndDuplicateCredentialIsDenied() throws Exception {
        var filter = new StagingAccessFilter(env("prod", "staging")
                .withProperty("SMARTPARK_STAGING_ACCESS_TOKEN", KEY));
        var health = new MockHttpServletRequest("GET", "/actuator/health");
        var chain = new MockFilterChain();
        filter.doFilter(health, new MockHttpServletResponse(), chain);
        assertThat(chain.getRequest()).isSameAs(health);

        var protectedHealth = new MockHttpServletRequest("GET", "/actuator/health");
        protectedHealth.addHeader("Authorization", "Bearer synthetic");
        var postHealth = new MockHttpServletRequest("POST", "/actuator/health");
        var duplicate = new MockHttpServletRequest("GET", "/api/v1/public/lots");
        duplicate.addHeader(StagingAccessFilter.HEADER, KEY);
        duplicate.addHeader(StagingAccessFilter.HEADER, KEY);
        for (var req : new MockHttpServletRequest[]{protectedHealth, postHealth, duplicate}) {
            var response = new MockHttpServletResponse();
            filter.doFilter(req, response, new MockFilterChain());
            assertThat(response.getStatus()).isEqualTo(403);
        }
    }
}
