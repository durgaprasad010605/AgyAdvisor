package com.agyadvisor.security;

import org.springframework.data.jpa.repository.JpaRepository;
import java.time.Instant;

public interface LoginSessions extends JpaRepository<LoginSession, String> {
    boolean existsByIdAndUserIdAndExpiresAtAfter(String id, long userId, Instant time);
    void deleteByUserId(long userId);
    void deleteByUserIdAndExpiresAtBefore(long userId, Instant time);
}
