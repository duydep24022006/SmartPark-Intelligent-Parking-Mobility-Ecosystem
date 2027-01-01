package com.smartpark.modules.identity.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.smartpark.common.api.ApiException;
import com.smartpark.common.api.ErrorCode;
import com.smartpark.common.security.TenantAuthorizationService;
import com.smartpark.modules.audit.service.AuditService;
import com.smartpark.modules.identity.dto.GoEmailOtpDtos;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository.Driver;
import com.smartpark.modules.identity.repository.GoEmailOtpRepository.PolicyRow;
import jakarta.annotation.PreDestroy;
import com.smartpark.common.security.TokenHasher;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import static com.smartpark.modules.identity.service.EmailOtpService.Purpose.*;

@Service
public final class GoEmailOtpAccountService {
    private final EmailOtpService otp;
    private final GoEmailOtpRepository repository;
    private final PasswordEncoder passwords;
    private final ObjectMapper mapper;
    private final TenantAuthorizationService authorization;
    private final AuditService audit;
    private final AuthService auth;
    private final Clock clock;
    private final boolean registrationEnabled;
    private final GoStrictEmailOtpPolicy strict;
    private final TransactionTemplate passwordTx;
    private final String dummyHash;
    private final SecureRandom random = new SecureRandom();
    // Keep external email work away from response timing and bound outstanding requests.
    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(12), r -> {
                Thread t = new Thread(r, "go-email-otp"); t.setDaemon(true); return t;
            });
    private final BurstLimiter requestLimiter = new BurstLimiter(10, 30);
    private final BurstLimiter verifyLimiter = new BurstLimiter(20, 60);

    public GoEmailOtpAccountService(EmailOtpService otp, GoEmailOtpRepository repository,
                                    PasswordEncoder passwords, ObjectMapper mapper,
                                    TenantAuthorizationService authorization, AuditService audit,
                                    AuthService auth, Clock clock, GoStrictEmailOtpPolicy strict, PlatformTransactionManager transactions,
                                    @Value("${SMARTPARK_GO_EMAIL_REGISTRATION_ENABLED:false}") boolean registrationEnabled) {
        this.otp=otp; this.repository=repository; this.passwords=passwords; this.mapper=mapper;
        this.authorization=authorization; this.audit=audit; this.auth=auth; this.clock=clock; this.registrationEnabled=registrationEnabled;
        this.strict=strict; this.passwordTx=new TransactionTemplate(transactions);
        this.passwordTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        this.dummyHash=strict.required()?passwords.encode(UUID.randomUUID().toString()):null;
    }

    @PreDestroy void stopWorker() { worker.shutdownNow(); }
    public boolean isEnabled() { return otp.isEnabled(); }
    private void requireEnabled() {
        if (!otp.isEnabled()) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Dịch vụ OTP email chưa khả dụng.");
    }
    private static ApiException invalid() { return new ApiException(ErrorCode.INVALID_CREDENTIALS, "Yêu cầu xác thực không hợp lệ hoặc đã hết hạn."); }
    private static ApiException validation() { return new ApiException(ErrorCode.VALIDATION_ERROR, "Vui lòng kiểm tra thông tin đã nhập."); }
    private static String email(String raw) {
        try { return EmailOtpService.normalizedEmail(raw); } catch (IllegalArgumentException e) { throw validation(); }
    }

    private PolicyRow policyRow(boolean lock) {
        if (!registrationEnabled) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Đăng ký bằng email chưa khả dụng.");
        var rows=repository.currentPolicy(clock.instant(), lock);
        if (rows.size()!=1) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Chưa có chính sách đăng ký được phê duyệt.");
        return rows.getFirst();
    }
    private GoEmailOtpDtos.Policy display(PolicyRow row) {
        try {
            var value=mapper.readTree(row.value());
            var title=value.path("title"); var text=value.path("text");
            if (title.isTextual() && text.isTextual() && !title.asText().isBlank() &&
                    !text.asText().isBlank() && title.asText().length()<=150 && text.asText().length()<=20_000) {
                return new GoEmailOtpDtos.Policy(row.id(),row.version(),title.asText(),text.asText());
            }
        } catch (Exception ignored) { /* Never display corrupt/unknown policy. */ }
        throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE, "Chưa có chính sách đăng ký được phê duyệt.");
    }
    public GoEmailOtpDtos.Policy registrationPolicy() {
        requireEnabled();
        return display(policyRow(false));
    }
    private PolicyRow requireConsent(Boolean accepted, UUID id, Integer version, boolean lock) {
        var row=policyRow(lock); display(row);
        if (!Boolean.TRUE.equals(accepted) || !row.id().equals(id) ||
                version==null || row.version()!=version) throw validation();
        return row;
    }

    private static String policyBinding(PolicyRow row) { return row.id()+":"+row.version(); }

    public GoEmailOtpDtos.Accepted request(GoEmailOtpDtos.Request request, String observedPeer) {
        requireEnabled();
        requestLimiter.take(observedPeer, clock.millis());
        if(strict.required() && request.purpose()==GoEmailOtpDtos.PublicPurpose.LOGIN) throw invalid();
        String dest=email(request.email());
        String policyContext=request.purpose()==GoEmailOtpDtos.PublicPurpose.REGISTRATION
                ? policyBinding(requireConsent(request.consentAccepted(),request.consentPolicyId(),request.consentVersion(),false))
                : "";
        UUID id=UUID.randomUUID();
        // All email/account eligibility lookups and provider calls happen asynchronously.
        // Existing, absent, ineligible, throttled and delivery failure get identical 202 response.
        submit(() -> {
            var purpose=EmailOtpService.Purpose.valueOf(request.purpose().name());
            if (purpose==REGISTRATION) {
                if (!repository.emailExists(dest)) otp.issue(id,dest,purpose,null,policyContext);
            } else {
                Driver user=repository.eligible(dest,clock.instant(),false);
                if (user!=null && repository.isVerified(user.id(),dest)) otp.issue(id,dest,purpose,user.id());
            }
        });
        return accepted(id);
    }
    private static GoEmailOtpDtos.Accepted accepted(UUID id) {
        return new GoEmailOtpDtos.Accepted("ACCEPTED",id,300,60);
    }
    private void submit(Runnable task) {
        try { worker.execute(() -> { try { task.run(); } catch (RuntimeException ignored) {
            // Generic response already returned. No request, account or provider details are logged.
        }}); } catch (RejectedExecutionException ignored) { /* fail closed, bounded queue */ }
    }

    public GoEmailOtpDtos.Status register(GoEmailOtpDtos.Register request, String observedPeer) {
        requireEnabled(); verifyLimiter.take(observedPeer,clock.millis());
        String dest=email(request.email());
        // Legacy clients must not silently reserve any unverified phone number.
        if (request.phone()!=null && !request.phone().isBlank()) throw validation();
        String name=request.fullName().trim(); if(name.isEmpty() || name.length()>150) throw validation();
        checkPassword(request.password()); String policyContext=policyBinding(requireConsent(request.consentAccepted(),request.consentPolicyId(),request.consentVersion(),false));
        return otp.consumeAndApply(request.challengeId(),dest,REGISTRATION,null,request.code(),policyContext,() -> {
            var policy=requireConsent(request.consentAccepted(),request.consentPolicyId(),request.consentVersion(),true);
            repository.lockRegistrationAccounts();
            if (repository.emailExists(dest)) throw invalid();
            String smartId=null;
            for (int i=0;i<10;i++) {
                String candidate="SP-"+String.format(java.util.Locale.ROOT,"%06X",random.nextInt(0x1000000));
                if (!repository.smartIdExists(candidate)) {smartId=candidate;break;}
            }
            if(smartId==null) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
            UUID user=UUID.randomUUID();
            repository.register(user,dest,name,smartId,passwords.encode(request.password()),policy);
            repository.markVerified(request.challengeId(),user);
            audit.record(user,null,"GO_EMAIL_REGISTERED","USER",user,null,Map.of("policyVersion",policy.version()),null);
            return new GoEmailOtpDtos.Status("REGISTERED");
        }).orElseThrow(GoEmailOtpAccountService::invalid);
    }

    private Driver eligibleVerified(String dest, boolean lock) {
        Driver driver=repository.eligible(dest,clock.instant(),lock);
        if(driver==null || !repository.isVerified(driver.id(),dest)) throw invalid();
        return driver;
    }
    private Driver sameVerified(String dest, UUID expected) {
        Driver driver=eligibleVerified(dest,true);
        if(!driver.id().equals(expected)) throw invalid();
        return driver;
    }

    public GoEmailOtpDtos.Status reset(GoEmailOtpDtos.Reset request, String observedPeer) {
        requireEnabled(); verifyLimiter.take(observedPeer,clock.millis()); checkPassword(request.newPassword());
        String dest=email(request.email()); Driver before=eligibleVerified(dest,false);
        return otp.consumeAndApply(request.challengeId(),dest,PASSWORD_RESET,before.id(),request.code(),() -> {
            Driver driver=sameVerified(dest,before.id());
            repository.resetPassword(driver.id(),passwords.encode(request.newPassword()),clock.instant(),request.challengeId());
            audit.record(driver.id(),null,"GO_PASSWORD_RESET","USER",driver.id(),null,Map.of("sessionsRevoked",true),null);
            return new GoEmailOtpDtos.Status("PASSWORD_RESET");
        }).orElseThrow(GoEmailOtpAccountService::invalid);
    }

    // Constructor private: only successful OTP action below can create this proof.
    static final class VerifiedDriver {
        private final UUID userId;
        private VerifiedDriver(UUID userId) { this.userId=userId; }
        UUID userId() { return userId; }
    }
    public AuthService.LoginResult login(GoEmailOtpDtos.Login request, String observedPeer) {
        requireEnabled(); verifyLimiter.take(observedPeer,clock.millis());
        if(strict.required()) throw invalid();
        String dest=email(request.email()); Driver before=eligibleVerified(dest,false);
        return otp.consumeAndApply(request.challengeId(),dest,LOGIN,before.id(),request.code(),() -> {
            Driver driver=sameVerified(dest,before.id());
            return auth.issueGoEmailSession(new VerifiedDriver(driver.id()),request.deviceLabel());
        }).orElseThrow(GoEmailOtpAccountService::invalid);
    }

    private record Candidate(UUID id,String email,String binding) {}
    private static String binding(String hash){return "GO_PASSWORD_LOGIN_V1:"+TokenHasher.sha256Hex(hash)+":DRIVER";}
    private static boolean deliverable(String dest){
        String domain=dest.substring(dest.lastIndexOf('@')+1);
        return !domain.equals("localhost") && !domain.endsWith(".invalid") && !domain.endsWith(".test")
                && !domain.endsWith(".local") && !domain.endsWith(".localhost");
    }
    private void requireStrict(){
        if(!strict.required()) throw new ApiException(ErrorCode.DEPENDENCY_UNAVAILABLE);
        requireEnabled();
    }
    private Candidate passwordProof(String dest,String password){
        if(password.getBytes(StandardCharsets.UTF_8).length>72) return null;
        return passwordTx.execute(status->{
            Driver driver=deliverable(dest)?repository.eligible(dest,clock.instant(),true):null;
            if(driver==null || !repository.isVerified(driver.id(),dest)){
                passwords.matches(password,dummyHash);return null;
            }
            if(!passwords.matches(password,driver.passwordHash())){
                failed(driver.id(),"INVALID_PASSWORD");return null;
            }
            return new Candidate(driver.id(),dest,binding(driver.passwordHash()));
        });
    }
    private Driver current(Candidate candidate,boolean lock){
        if(!strict.required() || !otp.isEnabled()) return null;
        Driver driver=repository.eligible(candidate.email(),clock.instant(),lock);
        return driver!=null && candidate.id().equals(driver.id()) && repository.isVerified(driver.id(),candidate.email())
                && candidate.binding().equals(binding(driver.passwordHash()))?driver:null;
    }
    private void failed(UUID user,String reason){
        repository.failedPasswordLogin(user,clock.instant());
        audit.record(user,null,"AUTH_LOGIN_FAILED","USER",user,null,Map.of("portal","GO","reason",reason),null);
    }

    public GoEmailOtpDtos.Accepted requestPasswordLogin(GoEmailOtpDtos.PasswordLoginRequest request,String peer){
        requireStrict();requestLimiter.take(peer,clock.millis());String dest=email(request.email());
        UUID challenge=UUID.randomUUID();
        Candidate candidate=passwordProof(dest,request.password());
        if(candidate!=null) submit(()->{
            if(current(candidate,false)!=null)
                otp.issue(challenge,dest,GO_PASSWORD_LOGIN,candidate.id(),candidate.binding());
        });
        return accepted(challenge);
    }

    static final class VerifiedPasswordDriver {
        private final Candidate candidate;
        private VerifiedPasswordDriver(Candidate candidate){this.candidate=candidate;}
        UUID userId(){return candidate.id();}
        boolean matches(String email,String hash){
            return candidate.email().equals(email) && candidate.binding().equals(binding(hash));
        }
    }
    public AuthService.LoginResult loginWithPasswordOtp(GoEmailOtpDtos.PasswordLoginVerify request,String peer){
        requireStrict();verifyLimiter.take(peer,clock.millis());String dest=email(request.email());
        Candidate candidate=passwordProof(dest,request.password());
        if(candidate==null) throw invalid();
        return otp.consumeAndApply(request.challengeId(),dest,GO_PASSWORD_LOGIN,candidate.id(),request.code(),candidate.binding(),()->{
            if(current(candidate,true)==null) throw invalid();
            return auth.issueGoPasswordEmailSession(new VerifiedPasswordDriver(candidate),request.deviceLabel());
        },()->{
            if(current(candidate,true)!=null) failed(candidate.id(),"INVALID_EMAIL_OTP");
        }).orElseThrow(GoEmailOtpAccountService::invalid);
    }

    private Driver ownDriver(boolean lock) {
        var principal=authorization.requireGoUser();
        String dest=email(repository.emailForUser(principal.userId()));
        Driver driver=repository.eligible(dest,clock.instant(),lock);
        if(driver==null || !driver.id().equals(principal.userId())) throw invalid();
        return driver;
    }
    public GoEmailOtpDtos.EnrollmentStatus enrollmentStatus() {
        requireEnabled(); Driver driver=ownDriver(false);
        return new GoEmailOtpDtos.EnrollmentStatus(repository.isVerified(driver.id(),driver.email()),driver.email());
    }
    public GoEmailOtpDtos.Accepted enrollmentRequest(GoEmailOtpDtos.EnrollmentRequest request,String observedPeer) {
        requireEnabled(); requestLimiter.take(observedPeer,clock.millis());
        Driver driver=ownDriver(false);
        if (!passwords.matches(request.currentPassword(),driver.passwordHash())) throw invalid();
        UUID id=UUID.randomUUID();
        submit(() -> {
            Driver current=repository.eligible(driver.email(),clock.instant(),false);
            if(current!=null && current.id().equals(driver.id()) &&
                    current.passwordHash().equals(driver.passwordHash()) && !repository.isVerified(current.id(),current.email()))
                otp.issue(id,current.email(),ENROLLMENT,current.id());
        });
        return accepted(id);
    }
    public GoEmailOtpDtos.Status enrollmentComplete(GoEmailOtpDtos.EnrollmentComplete request,String observedPeer) {
        requireEnabled(); verifyLimiter.take(observedPeer,clock.millis());
        Driver before=ownDriver(false);
        if(!passwords.matches(request.currentPassword(),before.passwordHash())) throw invalid();
        return otp.consumeAndApply(request.challengeId(),before.email(),ENROLLMENT,before.id(),request.code(),() -> {
            Driver current=ownDriver(true);
            if(!before.email().equals(current.email()) || !passwords.matches(request.currentPassword(),current.passwordHash())) throw invalid();
            repository.markVerified(request.challengeId(),current.id());
            audit.record(current.id(),null,"GO_EMAIL_VERIFIED","USER",current.id(),null,null,null);
            return new GoEmailOtpDtos.Status("EMAIL_VERIFIED");
        }).orElseThrow(GoEmailOtpAccountService::invalid);
    }

    private static void checkPassword(String value) {
        if(value==null || value.length()<8 || value.getBytes(StandardCharsets.UTF_8).length>72 ||
                !value.codePoints().anyMatch(Character::isLetter) || !value.codePoints().anyMatch(Character::isDigit)) throw validation();
    }

    /**
     * Bounded per-process abuse gate. The server-observed peer is not a trusted identity
     * behind every proxy; the global ceiling is always enforced, never bypassable by XFF.
     * The database separately serializes global/destination actual-send limits.
     */
    static final class BurstLimiter {
        private final int peerLimit, globalLimit;
        private long window=-1;
        private int global;
        private final Map<String,Integer> peers=new HashMap<>();
        BurstLimiter(int peerLimit,int globalLimit){this.peerLimit=peerLimit;this.globalLimit=globalLimit;}
        synchronized void take(String peer,long now) {
            long minute=Math.floorDiv(now,60_000);
            if(window!=minute){window=minute;global=0;peers.clear();}
            String key=peer==null||peer.length()>100?"unknown":peer;
            int used=peers.getOrDefault(key,0);
            if(global>=globalLimit || used>=peerLimit) throw new ApiException(ErrorCode.RATE_LIMITED);
            global++;peers.put(key,used+1);
        }
    }
}