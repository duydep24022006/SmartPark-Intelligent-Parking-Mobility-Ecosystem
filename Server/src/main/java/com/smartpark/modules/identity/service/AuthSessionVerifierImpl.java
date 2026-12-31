package com.smartpark.modules.identity.service;

import com.smartpark.common.security.AuthSessionVerifier;
import com.smartpark.modules.identity.repository.AuthSessionRepository;
import com.smartpark.modules.identity.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.util.UUID;

@Service
public class AuthSessionVerifierImpl implements AuthSessionVerifier {

    private final AuthSessionRepository authSessionRepository;
    private final UserRepository userRepository;
    private final Clock clock;
    @org.springframework.beans.factory.annotation.Autowired
    private GoStrictEmailOtpPolicy strict;
    @org.springframework.beans.factory.annotation.Autowired
    private com.smartpark.modules.identity.repository.GoEmailOtpRepository goOtp;

    public AuthSessionVerifierImpl(AuthSessionRepository authSessionRepository,
                                   UserRepository userRepository,
                                   Clock clock) {
        this.authSessionRepository = authSessionRepository;
        this.userRepository = userRepository;
        this.clock = clock;
    }

    @Override
    @Transactional(readOnly = true)
    public boolean isSessionActive(UUID authSessionId) {
        if (authSessionId == null) {
            return false;
        }
        return authSessionRepository.findById(authSessionId)
                .filter(session -> session.isActiveAt(clock.instant()))
                .filter(session -> strict==null || !strict.required() ||
                        session.getPortal()!=com.smartpark.common.domain.PortalType.GO ||
                        (session.isGoPasswordEmailVerified() && goOtp.strictDriverEligible(session.getUserId(),clock.instant(),false)))
                .flatMap(session -> userRepository.findById(session.getUserId()))
                .map(user -> "ACTIVE".equals(user.getStatus()))
                .orElse(false);
    }
}
