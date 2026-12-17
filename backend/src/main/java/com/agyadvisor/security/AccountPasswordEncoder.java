package com.agyadvisor.security;

import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.crypto.password.Pbkdf2PasswordEncoder;

import java.nio.charset.StandardCharsets;

final class AccountPasswordEncoder implements PasswordEncoder {
    private static final String PREFIX = "{pbkdf2-sha256-v1}";
    private final PasswordEncoder pbkdf2 = new Pbkdf2PasswordEncoder("", 16, 600_000,
            Pbkdf2PasswordEncoder.SecretKeyFactoryAlgorithm.PBKDF2WithHmacSHA256);
    private final PasswordEncoder bcrypt = new BCryptPasswordEncoder();

    @Override
    public String encode(CharSequence rawPassword) {
        return PREFIX + pbkdf2.encode(rawPassword);
    }

    @Override
    public boolean matches(CharSequence rawPassword, String encodedPassword) {
        if (encodedPassword.startsWith(PREFIX)) {
            String payload = encodedPassword.substring(PREFIX.length());
            return payload.matches("[0-9a-f]{96}") && pbkdf2.matches(rawPassword, payload);
        }
        return encodedPassword.startsWith("$2") && rawPassword.toString().getBytes(StandardCharsets.UTF_8).length <= 72
                && bcrypt.matches(rawPassword, encodedPassword);
    }

    @Override
    public boolean upgradeEncoding(String encodedPassword) {
        return encodedPassword.startsWith("$2");
    }
}
