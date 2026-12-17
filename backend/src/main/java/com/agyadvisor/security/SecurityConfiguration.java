package com.agyadvisor.security;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.security.oauth2.core.*;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import jakarta.servlet.http.Cookie;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import java.util.Arrays;
import java.util.List;

import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import java.time.Instant;
import java.util.Base64;

@org.springframework.context.annotation.Profile("!ui")
@Configuration
public class SecurityConfiguration {
    private static final List<String> PUBLIC_POSTS = List.of("/api/auth/register", "/api/auth/login",
            "/api/auth/forgot-password", "/api/auth/verify-otp", "/api/auth/resend-otp", "/api/auth/reset-password");

    @Bean
    SecretKey jwtKey(@Value("${app.jwt-secret}") String encoded) {
        byte[] bytes = Base64.getDecoder().decode(encoded);
        if (bytes.length < 32) throw new IllegalArgumentException("JWT_SECRET must contain at least 32 Base64-encoded bytes");
        return new SecretKeySpec(bytes, "HmacSHA256");
    }

    @Bean
    JwtEncoder encoder(SecretKey key) {
        return new NimbusJwtEncoder(new ImmutableSecret<>(key));
    }

    @Bean
    JwtDecoder decoder(SecretKey key, LoginSessions sessions) {
        var decoder = NimbusJwtDecoder.withSecretKey(key).macAlgorithm(MacAlgorithm.HS256).build();
        OAuth2TokenValidator<Jwt> active = jwt -> {
            if (jwt.getId() != null && jwt.getSubject() != null && jwt.getSubject().matches("[0-9]{1,18}")
                    && sessions.existsByIdAndUserIdAndExpiresAtAfter(jwt.getId(), Long.parseLong(jwt.getSubject()), Instant.now())) {
                return OAuth2TokenValidatorResult.success();
            }
            return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "Session expired", null));
        };
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer(Sessions.ISSUER), active));
        return decoder;
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return new AccountPasswordEncoder();
    }

    @Bean(defaultCandidate = false)
    ThreadPoolTaskExecutor recoveryDelivery() {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(2);
        executor.setMaxPoolSize(4);
        executor.setQueueCapacity(16);
        executor.setThreadNamePrefix("recovery-mail-");
        return executor;
    }

    @Bean
    SecurityFilterChain filter(HttpSecurity http, @Value("${app.secure-cookies}") boolean secure,
                               @Value("${server.address}") String serverAddress,
                               @Value("${app.cors.allowed-origins:}") String allowedOrigins) throws Exception {
        if (!secure && !List.of("127.0.0.1", "::1", "[::1]", "localhost").contains(serverAddress)) {
            throw new IllegalArgumentException("SECURE_COOKIES=false requires a loopback server address");
        }
        var csrf = new CookieCsrfTokenRepository();
        csrf.setCookieCustomizer(cookie -> cookie.httpOnly(true).secure(secure).sameSite("Lax").path("/api"));
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(Arrays.stream(allowedOrigins.split(",")).map(String::trim)
                .filter(origin -> !origin.isEmpty()).toList());
        cors.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE", "OPTIONS"));
        cors.setAllowedHeaders(List.of("Content-Type", "X-CSRF-TOKEN", "X-XSRF-TOKEN"));
        cors.setAllowCredentials(true);
        cors.validateAllowCredentials();
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", cors);
        return http.cors(config -> config.configurationSource(source))
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(config -> config.csrfTokenRepository(csrf))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(HttpMethod.GET, "/api/auth/csrf").permitAll()
                        .requestMatchers(HttpMethod.POST, PUBLIC_POSTS.toArray(String[]::new)).permitAll()
                        .requestMatchers("/api/**").authenticated().anyRequest().denyAll())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, failure) -> writeError(response, 401, "Sign in to continue"))
                        .accessDeniedHandler((request, response, failure) -> writeError(response, 403, "Request verification failed")))
                .oauth2ResourceServer(resource -> resource
                        .authenticationEntryPoint((request, response, failure) -> writeError(response, 401, "Your session has expired"))
                        .bearerTokenResolver(request -> {
                            String path = request.getServletPath();
                            if (path.equals("/api/auth/csrf") || ("POST".equals(request.getMethod()) && PUBLIC_POSTS.contains(path))) return null;
                            if (request.getCookies() != null) {
                                for (Cookie cookie : request.getCookies()) {
                                    if (cookie.getName().equals(Sessions.COOKIE)) return cookie.getValue();
                                }
                            }
                            return null;
                        }).jwt(jwt -> {}))
                .build();
    }

    private void writeError(jakarta.servlet.http.HttpServletResponse response, int status, String message)
            throws java.io.IOException {
        response.setStatus(status);
        response.setContentType("application/json");
        response.getWriter().write("{\"message\":\"" + message + "\"}");
    }
}
