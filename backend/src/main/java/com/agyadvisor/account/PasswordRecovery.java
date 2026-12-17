package com.agyadvisor.account;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "password_recoveries")
class PasswordRecovery {
    @Id Long userId;
    @Column(nullable = false, length = 36) String challengeId;
    @Column(length = 64) String otpVerifier;
    @Column(nullable = false) Instant issuedAt;
    @Column(nullable = false) Instant otpExpiresAt;
    @Column(nullable = false) int attempts;
    @Column(length = 64) String resetVerifier;
    Instant resetExpiresAt;

    protected PasswordRecovery() {}

    PasswordRecovery(long userId) { this.userId = userId; }

    boolean canVerify(Instant now) {
        return otpVerifier != null && attempts < 5 && now.isBefore(otpExpiresAt);
    }

    boolean canReset(Instant now) {
        return resetVerifier != null && resetExpiresAt != null && now.isBefore(resetExpiresAt);
    }
}
