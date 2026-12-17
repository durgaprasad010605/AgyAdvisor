package com.agyadvisor.account;

import com.agyadvisor.security.LoginSession;
import com.agyadvisor.security.LoginSessions;
import com.agyadvisor.security.SecurityConfiguration;
import com.agyadvisor.security.Sessions;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import jakarta.mail.Session;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(controllers = {AccountController.class, RecoveryController.class}, properties = {
        "app.jwt-secret=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        "app.otp-secret=AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=",
        "app.secure-cookies=true",
        "spring.mail.username=sender@example.test",
        "spring.mail.password=test-only",
        "app.mail-from=other@example.test",
        "app.mail-from-name=Équipe AgyAdvisor",
        "debug=false"
})
@ActiveProfiles("auth-test")
@Import({SecurityConfiguration.class, Sessions.class, AccountService.class, RecoveryService.class,
        RecoveryMail.class, RecoverySecrets.class, AuthRateLimits.class})
class AuthenticationApiTest {
    private static final String PASSWORD = "cool sunsets and long walks";
    private static final String NEW_PASSWORD = "morning coffee with fresh bread";
    private static final AtomicLong NEXT_IP = new AtomicLong(10);

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired PasswordEncoder passwords;
    @MockitoBean Students students;
    @MockitoBean LoginSessions sessions;
    @MockitoBean PasswordRecoveries recoveries;
    @MockitoBean JavaMailSender mail;

    private final Map<Long, Student> accounts = new ConcurrentHashMap<>();
    private final Map<Long, PasswordRecovery> challenges = new ConcurrentHashMap<>();
    private final Map<String, LoginSession> activeSessions = new ConcurrentHashMap<>();
    private final LinkedBlockingQueue<MimeMessage> messages = new LinkedBlockingQueue<>();
    private final AtomicLong nextId = new AtomicLong();
    private final String ip = "192.0.2." + NEXT_IP.getAndIncrement();

    @BeforeEach
    void storageDoubles() {
        when(students.findByUsername(anyString())).thenAnswer(call -> byIdentifier(call.getArgument(0), false));
        when(students.lockByUsername(anyString())).thenAnswer(call -> byIdentifier(call.getArgument(0), false));
        when(students.findByEmail(anyString())).thenAnswer(call -> byIdentifier(call.getArgument(0), true));
        when(students.lockByEmail(anyString())).thenAnswer(call -> byIdentifier(call.getArgument(0), true));
        when(students.findById(anyLong())).thenAnswer(call -> Optional.ofNullable(accounts.get(call.getArgument(0))));
        when(students.saveAndFlush(any(Student.class))).thenAnswer(call -> {
            Student student = call.getArgument(0);
            student.id = nextId.incrementAndGet();
            accounts.put(student.id, student);
            return student;
        });
        when(recoveries.findById(anyLong())).thenAnswer(call -> Optional.ofNullable(challenges.get(call.getArgument(0))));
        when(recoveries.save(any(PasswordRecovery.class))).thenAnswer(call -> {
            PasswordRecovery challenge = call.getArgument(0);
            challenges.put(challenge.userId, challenge);
            return challenge;
        });
        doAnswer(call -> {
            PasswordRecovery challenge = call.getArgument(0);
            challenges.remove(challenge.userId);
            return null;
        }).when(recoveries).delete(any(PasswordRecovery.class));
        when(sessions.save(any(LoginSession.class))).thenAnswer(call -> {
            LoginSession session = call.getArgument(0);
            activeSessions.put((String) ReflectionTestUtils.getField(session, "id"), session);
            return session;
        });
        when(sessions.existsByIdAndUserIdAndExpiresAtAfter(anyString(), anyLong(), any(Instant.class))).thenAnswer(call -> {
            LoginSession session = activeSessions.get(call.getArgument(0));
            return session != null && call.getArgument(1).equals(ReflectionTestUtils.getField(session, "userId"))
                    && ((Instant) ReflectionTestUtils.getField(session, "expiresAt")).isAfter(call.getArgument(2));
        });
        doAnswer(call -> { activeSessions.remove(call.getArgument(0)); return null; }).when(sessions).deleteById(anyString());
        doAnswer(call -> {
            activeSessions.values().removeIf(session -> call.getArgument(0).equals(ReflectionTestUtils.getField(session, "userId")));
            return null;
        }).when(sessions).deleteByUserId(anyLong());
        when(mail.createMimeMessage()).thenAnswer(call -> new MimeMessage(Session.getInstance(new Properties())));
        doAnswer(call -> { messages.add(call.getArgument(0)); return null; }).when(mail).send(any(MimeMessage.class));
    }

    @Test
    void registrationLoginSessionRestorationAndLegacyUpgrade() throws Exception {
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/register").contentType("application/json").content("{}")).andExpect(status().isForbidden());

        Cookie signedIn = session(register("mira", "mira@example.test"));
        Student user = byIdentifier("mira", false).orElseThrow();
        assertTrue(user.passwordHash.startsWith("{pbkdf2-sha256-v1}"));
        assertTrue(passwords.matches(PASSWORD, user.passwordHash));
        assertNotEquals(user.passwordHash, passwords.encode(PASSWORD));
        mvc.perform(get("/api/auth/me").cookie(signedIn)).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("mira")).andExpect(jsonPath("$.onboarded").value(false))
                .andExpect(jsonPath("$.passwordHash").doesNotExist());
        normalPost("register", registration("mira", "duplicate@example.test"), null, 409);
        normalPost("register", registration("othername", "mira@example.test"), null, 409);
        normalPost("register", Map.of("email", "not an email"), null, 400);
        normalPost("login", credentials("mira", "invalid"), null, 401);
        session(normalPost("login", credentials("MIRA", PASSWORD), null, 200));

        user.passwordHash = new BCryptPasswordEncoder().encode(PASSWORD);
        Cookie fromEmail = session(normalPost("login", credentials("MIRA@example.test", PASSWORD), null, 200));
        assertTrue(user.passwordHash.startsWith("{pbkdf2-sha256-v1}"));
        normalPost("logout", Map.of(), fromEmail, 204);
        mvc.perform(get("/api/auth/me").cookie(fromEmail)).andExpect(status().isUnauthorized());

        activeSessions.values().forEach(s -> ReflectionTestUtils.setField(s, "expiresAt", Instant.now().minusSeconds(1)));
        mvc.perform(get("/api/auth/me").cookie(signedIn)).andExpect(status().isUnauthorized());
    }

    @Test
    void recoveryEnforcesExpiryCooldownAttemptLimitAndSingleUse() throws Exception {
        String address = "recovery@example.test";
        Cookie original = session(register("recovery", address));
        Cookie other = session(register("different", "different@example.test"));
        var request = Map.of("email", address);
        var nonexistent = normalPost("forgot-password", Map.of("email", "unknown@example.test"), null, 202);
        var accepted = normalPost("forgot-password", request, null, 202);
        assertEquals(accepted.getResponse().getContentAsString(), nonexistent.getResponse().getContentAsString());
        String originalCode = deliveredCode(address);
        PasswordRecovery state = challenges.values().iterator().next();
        assertNotEquals(originalCode, state.otpVerifier);
        normalPost("resend-otp", request, null, 202);
        assertNull(messages.poll(300, TimeUnit.MILLISECONDS));
        state.otpExpiresAt = Instant.now().minusSeconds(1);
        normalPost("verify-otp", Map.of("email", address, "code", originalCode), null, 400);

        state.issuedAt = Instant.now().minusSeconds(61);
        normalPost("resend-otp", request, null, 202);
        String limitedCode = deliveredCode(address);
        assertNotEquals(originalCode, limitedCode);
        String wrong = limitedCode.equals("000000") ? "000001" : "000000";
        for (int i = 0; i < 5; i++) normalPost("verify-otp", Map.of("email", address, "code", wrong), null, 400);
        assertEquals(5, state.attempts);
        normalPost("verify-otp", Map.of("email", address, "code", limitedCode), null, 400);

        state.issuedAt = Instant.now().minusSeconds(61);
        normalPost("resend-otp", request, null, 202);
        String code = deliveredCode(address);
        assertNotEquals(limitedCode, code);
        normalPost("reset-password", reset(address, "A".repeat(43)), null, 400);
        var verified = normalPost("verify-otp", Map.of("email", address, "code", code), null, 200);
        assertEquals("no-store", verified.getResponse().getHeader("Cache-Control"));
        String token = json.readTree(verified.getResponse().getContentAsString()).get("token").asText();
        assertNotEquals(token, state.resetVerifier);
        normalPost("verify-otp", Map.of("email", address, "code", code), null, 400);
        normalPost("reset-password", reset("different@example.test", token), null, 400);
        normalPost("reset-password", reset(address, token), null, 204);
        normalPost("reset-password", reset(address, token), null, 400);
        mvc.perform(get("/api/auth/me").cookie(original)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me").cookie(other)).andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("different"));
        normalPost("login", credentials(address, PASSWORD), null, 401);
        normalPost("login", credentials(address, NEW_PASSWORD), null, 200);
    }

    @Test
    void expiredResetAuthorizationCannotChangePassword() throws Exception {
        String address = "expired@example.test";
        register("expired", address);
        normalPost("forgot-password", Map.of("email", address), null, 202);
        String code = deliveredCode(address);
        var verified = normalPost("verify-otp", Map.of("email", address, "code", code), null, 200);
        String token = json.readTree(verified.getResponse().getContentAsString()).get("token").asText();
        challenges.values().iterator().next().resetExpiresAt = Instant.now().minusSeconds(1);
        normalPost("reset-password", reset(address, token), null, 400);
        normalPost("login", credentials(address, PASSWORD), null, 200);
    }

    @Test
    void measuresPbkdf2WithLongPassphrases() {
        String hash = passwords.encode(PASSWORD);
        long start = System.nanoTime();
        for (int attempt = 0; attempt < 5; attempt++) assertTrue(passwords.matches(PASSWORD, hash));
        long average = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start) / 5;
        System.out.println("Mean PBKDF2 verification on this host: " + average + " ms");
    }

    @Test
    void loginRateLimitUsesCanonicalIdentifier() throws Exception {
        for (int attempt = 0; attempt < 10; attempt++) {
            normalPost("login", credentials(attempt % 2 == 0 ? "RATEUSER" : "rateuser", "bad pass"), null, 401);
        }
        normalPost("login", credentials("rateuser", "bad pass"), null, 429);
    }

    private Optional<Student> byIdentifier(String identifier, boolean email) {
        return accounts.values().stream().filter(account -> identifier.equals(email ? account.email : account.username)).findFirst();
    }

    private String deliveredCode(String expectedAddress) throws Exception {
        MimeMessage message = messages.poll(5, TimeUnit.SECONDS);
        assertNotNull(message);
        var sender = (InternetAddress) message.getFrom()[0];
        assertEquals("sender@example.test", sender.getAddress());
        assertEquals("Équipe AgyAdvisor", sender.getPersonal());
        assertArrayEquals(new InternetAddress[]{new InternetAddress(expectedAddress)}, message.getAllRecipients());
        var match = Pattern.compile("code is ([0-9]{6})").matcher((String) message.getContent());
        assertTrue(match.find());
        return match.group(1);
    }

    private Map<String, String> registration(String username, String address) {
        return Map.of("name", "Test Student", "phone", "+919876543210", "username", username,
                "email", address, "password", PASSWORD, "confirmPassword", PASSWORD);
    }

    private static Map<String, String> credentials(String identifier, String password) {
        return Map.of("identifier", identifier, "password", password);
    }

    private static Map<String, String> reset(String address, String token) {
        return Map.of("email", address, "token", token, "password", NEW_PASSWORD, "confirmPassword", NEW_PASSWORD);
    }

    private MvcResult register(String username, String address) throws Exception {
        return normalPost("register", registration(username, address), null, 201);
    }

    private MvcResult normalPost(String endpoint, Map<String, String> body, Cookie session, int expected) throws Exception {
        var csrf = mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn().getResponse();
        String token = json.readTree(csrf.getContentAsString()).get("token").asText();
        var request = post("/api/auth/" + endpoint).contentType("application/json").content(json.writeValueAsString(body))
                .cookie(csrf.getCookie("XSRF-TOKEN")).header("X-XSRF-TOKEN", token)
                .with(mock -> { mock.setRemoteAddr(ip); return mock; });
        if (session != null) request.cookie(session);
        return mvc.perform(request).andExpect(status().is(expected)).andReturn();
    }

    private static Cookie session(MvcResult result) {
        Cookie cookie = result.getResponse().getCookie(Sessions.COOKIE);
        assertNotNull(cookie);
        assertTrue(cookie.isHttpOnly());
        assertTrue(cookie.getSecure());
        return cookie;
    }
}
