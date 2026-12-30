package com.smartpark.common.security;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Production RFC 6238 TOTP service (HMAC-SHA1, 6 digits, 30s period, +-30s clock-skew window)
 * with AES-256-GCM at-rest secret encryption and bounded replay protection.
 * Uses only standard JDK 21 cryptography and stores encrypted payloads inside the existing
 * {@code users.two_fa_secret_hash} column with prefix {@code v1:aesgcm:} (zero schema changes).
 */
@Service
public class TotpService {

    public static final String ENCRYPTED_PREFIX = "v1:aesgcm:";
    private static final int MIN_KEY_BYTES = 32;
    private static final int MIN_SECRET_BYTES = 10; // 80-bit minimum per RFC 4226 / RFC 6238
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;
    private static final long TIME_STEP_SECONDS = 30L;
    private static final int ALLOWED_SKEW_STEPS = 1; // +-30 seconds
    private static final int CODE_DIGITS = 6;
    private static final int CODE_MODULO = 1_000_000;
    private static final long REPLAY_TTL_SECONDS = 90L;
    private static final int MAX_REPLAY_ENTRIES = 4096;

    private final SecretKeySpec aesKeySpec;
    private final SecureRandom secureRandom = new SecureRandom();
    private final ConcurrentHashMap<String, Long> usedStepCache = new ConcurrentHashMap<>();

    @Autowired
    public TotpService(@Value("${smartpark.security.totp.encryption-key:}") String encryptionKey) {
        this.aesKeySpec = deriveAesKeyIfConfigured(encryptionKey);
    }

    public boolean isConfigured() {
        return aesKeySpec != null;
    }

    public boolean isEncryptedTotpSecret(String storedValue) {
        return storedValue != null && storedValue.startsWith(ENCRYPTED_PREFIX);
    }

    public String encryptSecret(String base32Secret) {
        SecretKeySpec key = requireConfiguredKey();
        byte[] decoded = decodeBase32(base32Secret);
        if (decoded.length < MIN_SECRET_BYTES) {
            throw new IllegalArgumentException("TOTP Base32 secret must decode to at least 80 bits (10 bytes)");
        }
        String normalizedBase32 = normalizeBase32(base32Secret);
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] ciphertext = cipher.doFinal(normalizedBase32.getBytes(StandardCharsets.UTF_8));
            return ENCRYPTED_PREFIX
                    + Base64.getEncoder().encodeToString(iv)
                    + ":"
                    + Base64.getEncoder().encodeToString(ciphertext);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Failed to encrypt TOTP secret with AES-256-GCM", ex);
        }
    }

    public boolean verifyCode(UUID userId, String storedEncryptedSecret, String rawCode, Instant now) {
        if (userId == null || !isEncryptedTotpSecret(storedEncryptedSecret) || rawCode == null || now == null) {
            return false;
        }
        String candidate = rawCode.trim();
        if (candidate.length() != CODE_DIGITS || !isAllAsciiDigits(candidate)) {
            return false;
        }

        byte[] secretBytes = decryptToSecretBytes(storedEncryptedSecret);
        long currentStep = Math.floorDiv(now.getEpochSecond(), TIME_STEP_SECONDS);
        byte[] candidateBytes = candidate.getBytes(StandardCharsets.US_ASCII);

        for (long offset = -ALLOWED_SKEW_STEPS; offset <= ALLOWED_SKEW_STEPS; offset++) {
            long step = currentStep + offset;
            if (step < 0) {
                continue;
            }
            String expected = generateCodeForStep(secretBytes, step);
            if (MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII), candidateBytes)) {
                return markStepUsedIfNotReplayed(userId, step, now.getEpochSecond());
            }
        }
        return false;
    }

    public String generateCode(String base32Secret, Instant at) {
        byte[] secretBytes = decodeBase32(base32Secret);
        long step = Math.floorDiv(at.getEpochSecond(), TIME_STEP_SECONDS);
        return generateCodeForStep(secretBytes, step);
    }

    public static byte[] decodeBase32(String base32) {
        if (base32 == null || base32.isBlank()) {
            throw new IllegalArgumentException("TOTP Base32 secret must not be blank");
        }
        String clean = normalizeBase32(base32);
        if (clean.isEmpty()) {
            throw new IllegalArgumentException("TOTP Base32 secret must not be empty");
        }
        int outLen = (clean.length() * 5) / 8;
        byte[] out = new byte[outLen];
        int buffer = 0;
        int bitsLeft = 0;
        int index = 0;
        for (int i = 0; i < clean.length(); i++) {
            char c = clean.charAt(i);
            int val;
            if (c >= 'A' && c <= 'Z') {
                val = c - 'A';
            } else if (c >= '2' && c <= '7') {
                val = 26 + (c - '2');
            } else {
                throw new IllegalArgumentException("Invalid Base32 character in TOTP secret");
            }
            buffer = (buffer << 5) | val;
            bitsLeft += 5;
            if (bitsLeft >= 8) {
                out[index++] = (byte) ((buffer >> (bitsLeft - 8)) & 0xFF);
                bitsLeft -= 8;
            }
        }
        return out;
    }

    private byte[] decryptToSecretBytes(String storedEncryptedSecret) {
        SecretKeySpec key = requireConfiguredKey();
        String payload = storedEncryptedSecret.substring(ENCRYPTED_PREFIX.length());
        int sep = payload.indexOf(':');
        if (sep <= 0 || sep >= payload.length() - 1) {
            throw new IllegalStateException("Malformed encrypted TOTP secret payload");
        }
        try {
            byte[] iv = Base64.getDecoder().decode(payload.substring(0, sep));
            byte[] ciphertext = Base64.getDecoder().decode(payload.substring(sep + 1));
            if (iv.length != GCM_IV_BYTES) {
                throw new IllegalStateException("Invalid AES-GCM IV length for TOTP secret");
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
            String base32Secret = new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
            byte[] decoded = decodeBase32(base32Secret);
            if (decoded.length < MIN_SECRET_BYTES) {
                throw new IllegalStateException("Decrypted TOTP secret is shorter than minimum 80 bits");
            }
            return decoded;
        } catch (GeneralSecurityException | IllegalArgumentException ex) {
            throw new IllegalStateException("Failed to decrypt stored TOTP secret", ex);
        }
    }

    private String generateCodeForStep(byte[] secretBytes, long timeStep) {
        try {
            byte[] counter = ByteBuffer.allocate(8).putLong(timeStep).array();
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secretBytes, "HmacSHA1"));
            byte[] hmac = mac.doFinal(counter);
            int offset = hmac[hmac.length - 1] & 0x0F;
            int binary = ((hmac[offset] & 0x7F) << 24)
                    | ((hmac[offset + 1] & 0xFF) << 16)
                    | ((hmac[offset + 2] & 0xFF) << 8)
                    | (hmac[offset + 3] & 0xFF);
            int otp = binary % CODE_MODULO;
            return String.format(Locale.ROOT, "%06d", otp);
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Failed to compute RFC 6238 TOTP code", ex);
        }
    }

    private boolean markStepUsedIfNotReplayed(UUID userId, long timeStep, long nowEpochSec) {
        if (usedStepCache.size() >= MAX_REPLAY_ENTRIES) {
            usedStepCache.entrySet().removeIf(entry -> entry.getValue() <= nowEpochSec);
        }
        String replayKey = userId + ":" + timeStep;
        Long existingExpiry = usedStepCache.get(replayKey);
        if (existingExpiry != null && existingExpiry > nowEpochSec) {
            return false;
        }
        long newExpiry = nowEpochSec + REPLAY_TTL_SECONDS;
        Long prev = usedStepCache.put(replayKey, newExpiry);
        return prev == null || prev <= nowEpochSec;
    }

    private SecretKeySpec requireConfiguredKey() {
        if (aesKeySpec == null) {
            throw new IllegalStateException(
                    "smartpark.security.totp.encryption-key must be configured with at least 32 bytes for production TOTP"
            );
        }
        return aesKeySpec;
    }

    private static SecretKeySpec deriveAesKeyIfConfigured(String encryptionKey) {
        if (encryptionKey == null || encryptionKey.isBlank()) {
            return null;
        }
        byte[] raw = encryptionKey.getBytes(StandardCharsets.UTF_8);
        if (raw.length < MIN_KEY_BYTES) {
            throw new IllegalStateException(
                    "smartpark.security.totp.encryption-key must be at least 32 bytes when configured"
            );
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(raw);
            return new SecretKeySpec(digest, "AES");
        } catch (GeneralSecurityException ex) {
            throw new IllegalStateException("Unable to initialize SHA-256 for TOTP encryption key", ex);
        }
    }

    private static String normalizeBase32(String input) {
        return input.trim()
                .replace(" ", "")
                .replace("-", "")
                .replace("=", "")
                .toUpperCase(Locale.ROOT);
    }

    private static boolean isAllAsciiDigits(String value) {
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            if (c < '0' || c > '9') {
                return false;
            }
        }
        return true;
    }
}
