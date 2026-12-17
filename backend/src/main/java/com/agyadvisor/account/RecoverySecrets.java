package com.agyadvisor.account;

import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;

@Profile("!ui")
@Component
class RecoverySecrets {
    private final SecureRandom random = new SecureRandom();
    private final SecretKeySpec key;

    RecoverySecrets(@Value("${app.otp-secret:}") String encoded) {
        key = recoveryKey(encoded);
    }

    private static SecretKeySpec recoveryKey(String encoded) {
        if (encoded.isBlank()) return null;
        try {
            byte[] bytes = Base64.getDecoder().decode(encoded);
            if (bytes.length >= 32) return new SecretKeySpec(bytes, "HmacSHA256");
        } catch (IllegalArgumentException ignored) {
            // The encoded key can appear in exception details.
        }
        LoggerFactory.getLogger(RecoverySecrets.class)
                .warn("Password recovery unavailable: OTP_SECRET must contain at least 32 Base64-encoded bytes");
        return null;
    }

    boolean configured() { return key != null; }

    String code() { return String.format(Locale.ROOT, "%06d", random.nextInt(1_000_000)); }

    String token() {
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    String verifier(String purpose, long student, String challenge, String value) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(key);
            String input = purpose + ":" + student + ":" + challenge + ":" + value;
            return HexFormat.of().formatHex(mac.doFinal(input.getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("Recovery verifier unavailable", error);
        }
    }

    static boolean matches(String expected, String actual) {
        return MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),
                actual.getBytes(StandardCharsets.US_ASCII));
    }
}
