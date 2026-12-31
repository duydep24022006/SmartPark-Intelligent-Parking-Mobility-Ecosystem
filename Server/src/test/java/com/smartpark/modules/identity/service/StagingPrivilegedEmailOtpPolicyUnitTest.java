package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.domain.PortalType;
import com.smartpark.config.CorsProperties;
import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;

class StagingPrivilegedEmailOtpPolicyUnitTest {
    private static final String C="https://control.example.com",P="https://partner.example.com";
    private static final UUID ADMIN=UUID.randomUUID();
    private static final String MAPPING="CONTROL:"+ADMIN+":admin@example.com";
    private static final CorsProperties CORS=new CorsProperties(List.of(C,P));
    private static MockEnvironment env(String...profiles){
        var e=new MockEnvironment().withProperty("SMARTPARK_STAGING_ACCESS_TOKEN","a".repeat(64));
        e.setActiveProfiles(profiles);return e;
    }
    @Test void flagOffDoesNotChangeAuthOrAcceptPrivilegedOtp(){
        var policy=new StagingPrivilegedEmailOtpPolicy(env("prod"),CORS,false,false,"","","");
        assertThat(policy.enabled()).isFalse();
        assertThat(policy.requiresEmail(ADMIN,PortalType.CONTROL)).isFalse();
        assertThatThrownBy(()->policy.verifyOrigin(PortalType.CONTROL,C,"same-origin")).isInstanceOf(ApiException.class);
    }
    @Test void enabledOnlyInProtectedStageAndWithExplicitMappingAndDisjointOrigins(){
        for(var profiles:List.of(new String[]{"prod"},new String[]{"staging"},new String[]{"prod","staging","dev"},new String[]{"prod","staging","test"})){
            assertThatThrownBy(()->new StagingPrivilegedEmailOtpPolicy(env(profiles),CORS,true,true,MAPPING,C,P))
                    .isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(()->new StagingPrivilegedEmailOtpPolicy(env("prod","staging"),CORS,true,false,MAPPING,C,P))
                .isInstanceOf(IllegalStateException.class);
        for(String bad:List.of("",MAPPING+";"+MAPPING,"GO:"+ADMIN+":admin@example.com","CONTROL:"+ADMIN+":sample@smartpark.local")){
            assertThatThrownBy(()->new StagingPrivilegedEmailOtpPolicy(env("prod","staging"),CORS,true,true,bad,C,P))
                    .isInstanceOf(IllegalStateException.class);
        }
        assertThatThrownBy(()->new StagingPrivilegedEmailOtpPolicy(env("prod","staging"),CORS,true,true,MAPPING,C,C))
                .isInstanceOf(IllegalStateException.class);
        var policy=new StagingPrivilegedEmailOtpPolicy(env("prod","staging"),CORS,true,true,MAPPING,C,P);
        assertThat(policy.requiresEmail(ADMIN,PortalType.CONTROL)).isTrue();
        assertThat(policy.requiresEmail(ADMIN,PortalType.PARTNER)).isFalse();
        assertThat(policy.approved(PortalType.CONTROL,"admin@example.com").userId()).isEqualTo(ADMIN);
        policy.verifyOrigin(PortalType.CONTROL,C,"same-origin");
        assertThatThrownBy(()->policy.verifyOrigin(PortalType.CONTROL,P,"same-origin")).isInstanceOf(ApiException.class);
        assertThatThrownBy(()->policy.verifyOrigin(PortalType.CONTROL,C,"cross-site")).isInstanceOf(ApiException.class);
    }
}
