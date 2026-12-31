package com.smartpark.modules.identity.service;

import com.smartpark.config.CorsProperties;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import java.util.List;
import static org.assertj.core.api.Assertions.*;

class GoStrictEmailOtpPolicyUnitTest {
    private static final String HTTPS="https://go.example.com", HTTP="http://localhost:3003";
    private final CorsProperties cors=new CorsProperties(List.of(HTTPS,HTTP,"https://partner.example.com"));
    private MockEnvironment env(String... profiles){
        var env=new MockEnvironment();env.setActiveProfiles(profiles);return env;
    }
    @Test void defaultOffDoesNotRequireEmailOrOrigin(){
        assertThat(new GoStrictEmailOtpPolicy(false,false,"",cors,env("prod")).required()).isFalse();
    }
    @Test void strictCannotStartWithoutEmailOrExactOrigins(){
        assertThatThrownBy(()->new GoStrictEmailOtpPolicy(true,false,HTTPS,cors,env("prod"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->new GoStrictEmailOtpPolicy(true,true,"",cors,env("prod"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->new GoStrictEmailOtpPolicy(true,true,"https://evil.example.com",cors,env("prod"))).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->new GoStrictEmailOtpPolicy(true,true,HTTPS+"/",cors,env("prod"))).isInstanceOf(IllegalArgumentException.class);
    }
    @Test void localHttpOnlyDevOrTestNotMixedProd(){
        assertThat(new GoStrictEmailOtpPolicy(true,true,HTTP,cors,env("test")).required()).isTrue();
        assertThat(new GoStrictEmailOtpPolicy(true,true,HTTPS,cors,env("prod")).required()).isTrue();
        for(String[] profiles:new String[][]{{"production"},{"dev","prod"},{"test","staging"},{}}){
            assertThatThrownBy(()->new GoStrictEmailOtpPolicy(true,true,HTTP,cors,env(profiles))).isInstanceOf(IllegalArgumentException.class);
        }
    }
}
