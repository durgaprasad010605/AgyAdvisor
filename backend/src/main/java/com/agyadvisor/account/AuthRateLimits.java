package com.agyadvisor.account;

import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

@Profile("!ui")
@Component
class AuthRateLimits {
    private static final Duration WINDOW = Duration.ofMinutes(15);
    private static final int MAX_KEYS = 20_000;
    private final Map<String, Counter> counters = new HashMap<>();
    private Instant pruneAfter = Instant.EPOCH;

    synchronized void check(String operation, String ip, String identifier, int ipLimit, int identifierLimit) {
        Instant now = Instant.now();
        if (!now.isBefore(pruneAfter)) {
            counters.values().removeIf(counter -> !now.isBefore(counter.until));
            pruneAfter = now.plusSeconds(30);
        }
        take(operation + ":ip:" + ip, ipLimit, now);
        take(operation + ":account:" + identifier, identifierLimit, now);
    }

    private void take(String key, int limit, Instant now) {
        Counter counter = counters.get(key);
        if (counter == null || !now.isBefore(counter.until)) {
            if (counter == null && counters.size() >= MAX_KEYS) throw limited();
            counter = new Counter(now.plus(WINDOW));
            counters.put(key, counter);
        }
        if (counter.count >= limit) throw limited();
        counter.count++;
    }

    private static ResponseStatusException limited() {
        return new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many attempts. Try again later.");
    }

    private static final class Counter {
        final Instant until;
        int count;

        Counter(Instant until) { this.until = until; }
    }
}
