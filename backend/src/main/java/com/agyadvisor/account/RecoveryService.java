package com.agyadvisor.account;

import com.agyadvisor.security.Sessions;
import org.springframework.context.annotation.Profile;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

@Profile("!ui")
@Service
class RecoveryService {
    static final Duration OTP_LIFETIME = Duration.ofMinutes(5);
    static final Duration RESEND_COOLDOWN = Duration.ofSeconds(60);
    private static final Duration RESET_LIFETIME = Duration.ofMinutes(5);

    private final Students students;
    private final PasswordRecoveries recoveries;
    private final RecoverySecrets secrets;
    private final PasswordEncoder passwords;
    private final Sessions sessions;

    RecoveryService(Students students, PasswordRecoveries recoveries, RecoverySecrets secrets,
                    PasswordEncoder passwords, Sessions sessions) {
        this.students = students;
        this.recoveries = recoveries;
        this.secrets = secrets;
        this.passwords = passwords;
        this.sessions = sessions;
    }

    // All operations lock the student before touching recovery or session state.
    @Transactional
    Optional<Delivery> issue(String email) {
        var student = students.lockByEmail(email).orElse(null);
        if (student == null) return Optional.empty();
        Instant now = Instant.now();
        var challenge = recoveries.findById(student.id).orElseGet(() -> new PasswordRecovery(student.id));
        if (challenge.canReset(now) || (challenge.issuedAt != null
                && now.isBefore(challenge.issuedAt.plus(RESEND_COOLDOWN)))) return Optional.empty();

        String code;
        do {
            code = secrets.code();
        } while (challenge.otpVerifier != null && matches(challenge, "otp", challenge.otpVerifier, code));

        challenge.challengeId = UUID.randomUUID().toString();
        challenge.otpVerifier = secrets.verifier("otp", student.id, challenge.challengeId, code);
        challenge.issuedAt = now;
        challenge.otpExpiresAt = now.plus(OTP_LIFETIME);
        challenge.attempts = 0;
        challenge.resetVerifier = null;
        challenge.resetExpiresAt = null;
        recoveries.save(challenge);
        return Optional.of(new Delivery(student.email, code));
    }

    @Transactional
    Optional<String> verify(String email, String code) {
        var student = students.lockByEmail(email).orElse(null);
        if (student == null) return Optional.empty();
        var challenge = recoveries.findById(student.id).orElse(null);
        Instant now = Instant.now();
        if (challenge == null || !challenge.canVerify(now)) return Optional.empty();

        challenge.attempts++;
        if (!matches(challenge, "otp", challenge.otpVerifier, code)) return Optional.empty();

        String token = secrets.token();
        challenge.otpVerifier = null;
        challenge.resetVerifier = secrets.verifier("reset", student.id, challenge.challengeId, token);
        challenge.resetExpiresAt = now.plus(RESET_LIFETIME);
        return Optional.of(token);
    }

    @Transactional
    boolean reset(String email, String token, String password) {
        var student = students.lockByEmail(email).orElse(null);
        if (student == null) return false;
        var challenge = recoveries.findById(student.id).orElse(null);
        if (challenge == null || !challenge.canReset(Instant.now())
                || !matches(challenge, "reset", challenge.resetVerifier, token)) return false;

        student.passwordHash = passwords.encode(password);
        recoveries.delete(challenge);
        sessions.revokeAll(student.id);
        return true;
    }

    private boolean matches(PasswordRecovery challenge, String purpose, String expected, String supplied) {
        return RecoverySecrets.matches(expected,
                secrets.verifier(purpose, challenge.userId, challenge.challengeId, supplied));
    }

    record Delivery(String address, String code) {}
}
