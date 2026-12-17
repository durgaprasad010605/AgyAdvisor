package com.agyadvisor.security;

import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

@org.springframework.context.annotation.Profile("!ui")
@Service
public class Sessions {
    public static final String COOKIE = "agy_session";
    static final String ISSUER = "agyadvisor";
    private static final Duration LIFETIME = Duration.ofHours(8);

    private final JwtEncoder encoder;
    private final LoginSessions sessions;
    private final boolean secure;

    public Sessions(JwtEncoder encoder, LoginSessions sessions, @Value("${app.secure-cookies}") boolean secure) {
        this.encoder = encoder;
        this.sessions = sessions;
        this.secure = secure;
    }

    @Transactional
    public void open(long userId, HttpServletResponse response) {
        var now = Instant.now();
        var expiry = now.plus(LIFETIME);
        var id = UUID.randomUUID().toString();
        var claims = JwtClaimsSet.builder().issuer(ISSUER).subject(Long.toString(userId))
                .id(id).issuedAt(now).expiresAt(expiry).build();
        var token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(MacAlgorithm.HS256).build(), claims));
        sessions.deleteByUserIdAndExpiresAtBefore(userId, now);
        sessions.save(new LoginSession(id, userId, expiry));
        cookie(response, token.getTokenValue(), LIFETIME);
    }

    public void close(String sessionId, HttpServletResponse response) {
        sessions.deleteById(sessionId);
        cookie(response, "", Duration.ZERO);
    }

    @Transactional
    public void revokeAll(long userId) {
        sessions.deleteByUserId(userId);
    }

    private void cookie(HttpServletResponse response, String value, Duration age) {
        response.addHeader(HttpHeaders.SET_COOKIE, ResponseCookie.from(COOKIE, value)
                .httpOnly(true).secure(secure).sameSite("Lax").path("/api").maxAge(age).build().toString());
    }
}
