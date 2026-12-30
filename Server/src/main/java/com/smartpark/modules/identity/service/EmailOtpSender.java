package com.smartpark.modules.identity.service;

import java.util.UUID;

/** Internal transport boundary. Acceptance is not proof of mailbox delivery. */
@FunctionalInterface
interface EmailOtpSender {
    boolean send(UUID challengeId, String normalizedEmail, String code);
}