package com.smartpark.modules.identity.service;

import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.domain.PortalType;
import com.smartpark.common.security.SmartParkPrincipal;
import com.smartpark.common.security.TokenHasher;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.GoEmailOtpDtos;
import com.smartpark.modules.identity.dto.StagingPrivilegedEmailOtpDtos;
import com.smartpark.modules.identity.repository.StagingPrivilegedEmailOtpRepository;
import jakarta.annotation.PreDestroy;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Collectors;

/** Password + separate email challenge, only for explicitly approved staging identities. */
@Service
public final class StagingPrivilegedEmailOtpService {
    private final StagingPrivilegedEmailOtpPolicy policy;
    private final EmailOtpService otp;
    private final StagingPrivilegedEmailOtpRepository repo;
    private final AuthService auth;
    private final AuditService audit;
    private final PasswordEncoder passwords;
    private final Clock clock;
    private final TransactionTemplate tx;
    private final String dummyHash;
    private final ThreadPoolExecutor worker=new ThreadPoolExecutor(2,2,0,TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8),r->{Thread t=new Thread(r,"staging-privileged-email-otp");t.setDaemon(true);return t;});
    private final GoEmailOtpAccountService.BurstLimiter requests=new GoEmailOtpAccountService.BurstLimiter(10,30);
    private final GoEmailOtpAccountService.BurstLimiter verifies=new GoEmailOtpAccountService.BurstLimiter(20,60);

    public StagingPrivilegedEmailOtpService(StagingPrivilegedEmailOtpPolicy policy,EmailOtpService otp,
            StagingPrivilegedEmailOtpRepository repo,AuthService auth,AuditService audit,
            PasswordEncoder passwords,Clock clock,PlatformTransactionManager manager) {
        this.policy=policy;this.otp=otp;this.repo=repo;this.auth=auth;this.audit=audit;
        this.passwords=passwords;this.clock=clock;this.tx=new TransactionTemplate(manager);
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        dummyHash=policy.enabled()?passwords.encode(UUID.randomUUID().toString()):null;
    }

    @PreDestroy void close(){worker.shutdownNow();}
    private void requireEnabled(){
        if(!policy.enabled() || !otp.isEnabled())throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
    }

    public GoEmailOtpDtos.Accepted request(PortalType portal,StagingPrivilegedEmailOtpDtos.Request input,String peer) {
        requireEnabled();requests.take(peer,clock.millis());String dest=normalized(input.email());
        UUID challenge=UUID.randomUUID();
        Candidate candidate=passwordProof(portal,dest,input.password());
        if(candidate!=null) {
            try { worker.execute(()-> {
                try {
                    // Queue contains only the non-secret context fingerprint, never the raw password.
                    var current=current(candidate,false);
                    if(current!=null)otp.issue(challenge,dest,purpose(portal),candidate.userId(),candidate.binding());
                } catch(RuntimeException ignored) { /* generic response, no provider data or credentials logged */ }
            }); } catch(RejectedExecutionException ignored) { /* generic acceptance remains identical */ }
        }
        return new GoEmailOtpDtos.Accepted("ACCEPTED",challenge,300,60);
    }

    public AuthService.LoginResult login(PortalType portal,StagingPrivilegedEmailOtpDtos.Login input,String peer) {
        requireEnabled();verifies.take(peer,clock.millis());String dest=normalized(input.email());
        Candidate candidate=passwordProof(portal,dest,input.password());
        if(candidate==null)throw invalid();
        return otp.consumeAndApply(input.challengeId(),dest,purpose(portal),candidate.userId(),input.code(),candidate.binding(),
                ()->{
                    var account=current(candidate,true);
                    if(account==null)throw invalid();
                    return auth.issueStagingPrivilegedEmailSession(new VerifiedPrivilege(candidate,account.grants()),input.deviceLabel());
                },
                ()->{
                    var account=current(candidate,true);
                    if(account!=null)failed(account.id(),portal,"INVALID_EMAIL_OTP");
                }).orElseThrow(StagingPrivilegedEmailOtpService::invalid);
    }

    private Candidate passwordProof(PortalType portal,String email,String password) {
        return tx.execute(status->{
            var approved=policy.approved(portal,email);
            var account=approved==null?null:repo.account(email,portal,true);
            if(account==null || !approved.userId().equals(account.id())) {
                passwords.matches(password,dummyHash); // equivalent bcrypt work, no account enumeration
                return null;
            }
            boolean correct=passwords.matches(password,account.passwordHash());
            if(!account.eligible(clock.instant()))return null;
            if(!correct){failed(account.id(),portal,"INVALID_PASSWORD");return null;}
            return new Candidate(account.id(),email,portal,binding(account.passwordHash(),account.grants(),portal));
        });
    }

    private StagingPrivilegedEmailOtpRepository.Account current(Candidate candidate,boolean lock) {
        if(!policy.enabled() || !otp.isEnabled())return null;
        var approved=policy.approved(candidate.portal(),candidate.email());
        var account=approved==null?null:repo.account(candidate.email(),candidate.portal(),lock);
        if(account==null || !candidate.userId().equals(approved.userId()) || !candidate.userId().equals(account.id())
                || !account.eligible(clock.instant())
                || !candidate.binding().equals(binding(account.passwordHash(),account.grants(),candidate.portal())))return null;
        return account;
    }

    private void failed(UUID user,PortalType portal,String reason) {
        repo.failed(user,clock.instant());
        audit.record(user,null,"AUTH_LOGIN_FAILED","USER",user,null,Map.of("portal",portal.name(),"reason",reason),
                "Staging privileged login failed");
    }

    private record Candidate(UUID userId,String email,PortalType portal,String binding) {}
    static final class VerifiedPrivilege {
        private final Candidate candidate;
        private final List<SmartParkPrincipal.RoleGrant> grants;
        private VerifiedPrivilege(Candidate candidate,List<SmartParkPrincipal.RoleGrant> grants){
            this.candidate=candidate;this.grants=List.copyOf(grants);
        }
        UUID userId(){return candidate.userId();}
        String email(){return candidate.email();}
        PortalType portal(){return candidate.portal();}
        boolean matches(String passwordHash,List<SmartParkPrincipal.RoleGrant> current){
            return new HashSet<>(grants).equals(new HashSet<>(current))
                    && candidate.binding().equals(binding(passwordHash,current,portal()));
        }
    }

    private static String binding(String passwordHash,List<SmartParkPrincipal.RoleGrant> grants,PortalType portal){
        // Framed by EmailOtpService HMAC; changes to password or exact portal grants invalidate challenge.
        return portal.name()+":"+TokenHasher.sha256Hex(passwordHash)+":"+grants.stream()
                .map(g->g.role().name()+":"+g.lotId()).sorted().collect(Collectors.joining(","));
    }
    private static EmailOtpService.Purpose purpose(PortalType portal){
        return switch(portal){
            case CONTROL -> EmailOtpService.Purpose.CONTROL_LOGIN;
            case PARTNER -> EmailOtpService.Purpose.PARTNER_LOGIN;
            default -> throw invalid();
        };
    }
    private static String normalized(String email){
        try{return EmailOtpService.normalizedEmail(email);}
        catch(IllegalArgumentException e){throw new ApiException(ErrorCode.VALIDATION_ERROR);}
    }
    private static ApiException invalid(){return new ApiException(ErrorCode.INVALID_CREDENTIALS);}
}
