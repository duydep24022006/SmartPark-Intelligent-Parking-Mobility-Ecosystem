package com.smartpark.modules.wallet.service;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class VnpaySandboxTest {
    @Test
    void missingSettingsOrProductionDisableSandbox() {
        var env = new MockEnvironment();
        String secret = UUID.randomUUID().toString();
        String url = "https://example.invalid/return";
        env.setActiveProfiles("dev");
        assertThat(new VnpaySandbox(env,"TEST0001","",url).enabled()).isFalse();
        assertThat(new VnpaySandbox(env,"",secret,url).enabled()).isFalse();
        assertThat(new VnpaySandbox(env,"TEST0001",secret,"").enabled()).isFalse();
        env.setActiveProfiles("prod","dev");
        assertThat(new VnpaySandbox(env,"TEST0001",secret,url).enabled()).isFalse();
    }
}
