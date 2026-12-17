package com.agyadvisor.security;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "login_sessions")
public class LoginSession {
    @Id @Column(length = 36) String id;
    @Column(nullable = false) long userId;
    @Column(nullable = false) Instant expiresAt;

    protected LoginSession() {}

    LoginSession(String id, long userId, Instant expiresAt) {
        this.id = id;
        this.userId = userId;
        this.expiresAt = expiresAt;
    }
}
