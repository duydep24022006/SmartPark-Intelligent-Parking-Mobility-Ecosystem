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
    @Test
    void dedicatedOptInUsesOnlyExactOfficialTestEndpoints() {
        var env=new MockEnvironment();String secret=UUID.randomUUID().toString();
        String origin="https://vnpay-demo.example.invalid", returnUrl=origin+"/topup";
        String property="smartpark.vnpay.sandbox.checkout-url";
        env.setActiveProfiles("prod","staging","staging-demo");
        env.setProperty("smartpark.vnpay.sandbox.dedicated-demo.origin",origin);
        env.setProperty("smartpark.vnpay.sandbox.dedicated-demo.enabled","true");
        env.setProperty(property,"https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html");
        assertThat(new VnpaySandbox(env,"TEST0001",secret,returnUrl).enabled()).isFalse();
        env.setProperty("smartpark.vnpay.sandbox.enabled","true");
        for(String host:java.util.List.of("sandbox.vnpaytest.vn","sandbox.vnpayment.vn")){
            env.setProperty(property,"https://"+host+"/paymentv2/vpcpay.html");
            var gateway=new VnpaySandbox(env,"TEST0001",secret,returnUrl);
            assertThat(gateway.enabled()).isTrue();assertThat(gateway.dedicatedDemo()).isTrue();
            var now=java.time.Instant.now();
            assertThat(gateway.checkout("synthetic",10000,now,now.plusSeconds(900),"127.0.0.1"))
                    .startsWith("https://"+host+"/paymentv2/vpcpay.html?").contains("vnp_Amount=1000000&");
        }
        for(String url:java.util.List.of("","http://sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
                "https://sandbox.vnpaytest.vn.attacker.invalid/paymentv2/vpcpay.html","https://evil.sandbox.vnpaytest.vn/paymentv2/vpcpay.html",
                "https://sandbox.vnpaytest.vn:443/paymentv2/vpcpay.html","https://sandbox.vnpaytest.vn/other",
                "https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html?bad=1","https://sandbox.vnpaytest.vn@evil.invalid/paymentv2/vpcpay.html",
                "https://pay.vnpay.vn/paymentv2/vpcpay.html")){
            env.setProperty(property,url);assertThat(new VnpaySandbox(env,"TEST0001",secret,returnUrl).enabled()).isFalse();
        }
        env.setProperty(property,"https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html");
        assertThat(new VnpaySandbox(env,"TEST0001",secret,"https://go.example.invalid/topup").enabled()).isFalse();
        env.setActiveProfiles("prod","staging");assertThat(new VnpaySandbox(env,"TEST0001",secret,returnUrl).enabled()).isFalse();
        env.setActiveProfiles("prod","staging","staging-demo","dev");assertThat(new VnpaySandbox(env,"TEST0001",secret,returnUrl).enabled()).isFalse();
        assertThat(VnpaySandbox.scaledAmount(10_000)).isEqualTo("1000000");assertThat(VnpaySandbox.scaledAmount(50_000_000)).isEqualTo("5000000000");
        for(long invalid:new long[]{Long.MIN_VALUE,0,9_999,50_000_001,Long.MAX_VALUE})assertThat(VnpaySandbox.validAmount(invalid)).isFalse();
    }
}
