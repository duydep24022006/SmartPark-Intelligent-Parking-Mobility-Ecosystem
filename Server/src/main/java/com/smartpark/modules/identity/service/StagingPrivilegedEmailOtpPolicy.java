package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.config.CorsProperties;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.*;

/** Explicit, server-only staging approval for existing accounts. Never trusts arbitrary legacy email. */
@Component
public final class StagingPrivilegedEmailOtpPolicy {
    private final boolean enabled;
    private final Map<String,Account> byEmail;
    private final Set<String> byUser;
    private final Map<PortalType,Set<String>> origins;

    record Account(UUID userId,String email,PortalType portal) {}

    public StagingPrivilegedEmailOtpPolicy(Environment environment,CorsProperties cors,
            @Value("${SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED:false}") boolean enabled,
            @Value("${SMARTPARK_EMAIL_OTP_ENABLED:false}") boolean emailEnabled,
            @Value("${SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ACCOUNTS:}") String accounts,
            @Value("${SMARTPARK_STAGING_CONTROL_EMAIL_OTP_ALLOWED_ORIGINS:}") String controlOrigins,
            @Value("${SMARTPARK_STAGING_PARTNER_EMAIL_OTP_ALLOWED_ORIGINS:}") String partnerOrigins) {
        this.enabled=enabled;
        if(!enabled){byEmail=Map.of();byUser=Set.of();origins=Map.of();return;}
        String perimeter=environment.getProperty("SMARTPARK_STAGING_ACCESS_TOKEN");
        if(!emailEnabled || !environment.acceptsProfiles(Profiles.of("prod & staging & !dev & !test"))
                || perimeter==null || !perimeter.matches("[a-f0-9]{64}")) {
            throw new IllegalStateException("Privileged email OTP requires the protected staging profile and email OTP");
        }
        try {
            Map<String,Account> emailMap=new HashMap<>();
            Set<String> userKeys=new HashSet<>();
            Map<String,UUID> canonicalOwners=new HashMap<>();
            for(String entry:accounts.split(";",-1)) {
                String[] fields=entry.trim().split(":",3);
                if(fields.length!=3)throw new IllegalArgumentException();
                PortalType portal=PortalType.valueOf(fields[0]);
                if(portal!=PortalType.CONTROL && portal!=PortalType.PARTNER)throw new IllegalArgumentException();
                UUID userId=UUID.fromString(fields[1]);
                String email=EmailOtpService.normalizedEmail(fields[2]);
                if(!email.equals(fields[2]) || email.endsWith(".local") || email.endsWith(".invalid")
                        || email.endsWith(".test") || email.endsWith(".localhost"))throw new IllegalArgumentException();
                UUID owner=canonicalOwners.putIfAbsent(email,userId);
                if(owner!=null && !owner.equals(userId))throw new IllegalArgumentException();
                if(emailMap.putIfAbsent(key(portal,email),new Account(userId,email,portal))!=null
                        || !userKeys.add(key(portal,userId.toString())))throw new IllegalArgumentException();
            }
            if(emailMap.isEmpty())throw new IllegalArgumentException();
            Set<String> control=parseOrigins(controlOrigins,cors);
            Set<String> partner=parseOrigins(partnerOrigins,cors);
            if(!Collections.disjoint(control,partner))throw new IllegalArgumentException();
            byEmail=Map.copyOf(emailMap);byUser=Set.copyOf(userKeys);
            origins=Map.of(PortalType.CONTROL,control,PortalType.PARTNER,partner);
        } catch(RuntimeException ignored) {
            // Do not log the configured email addresses, user IDs or origin values.
            throw new IllegalStateException("Invalid approved staging email OTP account/origin configuration");
        }
    }

    private static Set<String> parseOrigins(String raw,CorsProperties cors) {
        Set<String> result=new HashSet<>();
        for(String value:raw.split(",",-1)) {
            String origin=value.trim();URI uri=URI.create(origin);
            if(!"https".equals(uri.getScheme()) || uri.getHost()==null || uri.getUserInfo()!=null
                    || uri.getPort()!=-1 || (uri.getPath()!=null&&!uri.getPath().isEmpty())
                    || uri.getQuery()!=null || uri.getFragment()!=null || !cors.allowedOrigins().contains(origin)
                    || !result.add(origin))throw new IllegalArgumentException();
        }
        if(result.isEmpty())throw new IllegalArgumentException();
        return Set.copyOf(result);
    }

    public boolean enabled(){return enabled;}
    Account approved(PortalType portal,String email){return byEmail.get(key(portal,email));}
    public boolean requiresEmail(UUID userId,PortalType portal){
        return enabled && byUser.contains(key(portal,userId.toString()));
    }
    public void verifyOrigin(PortalType portal,String origin,String fetchSite) {
        if(!enabled)throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
        if(fetchSite!=null && !"same-origin".equalsIgnoreCase(fetchSite)
                || origin==null || !origins.getOrDefault(portal,Set.of()).contains(origin)) {
            throw new ApiException(ErrorCode.FORBIDDEN);
        }
    }
    private static String key(PortalType portal,String value){return portal.name()+":"+value;}
}
