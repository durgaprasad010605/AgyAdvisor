package com.agyadvisor.account;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.core.task.TaskExecutor;
import org.springframework.core.task.TaskRejectedException;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@Profile("!ui")
@RestController
@RequestMapping("/api/auth")
class RecoveryController {
    private static final org.slf4j.Logger LOG = LoggerFactory.getLogger(RecoveryController.class);
    private final RecoveryService recovery;
    private final RecoveryMail mail;
    private final RecoverySecrets secrets;
    private final AuthRateLimits limits;
    private final TaskExecutor delivery;

    RecoveryController(RecoveryService recovery, RecoveryMail mail, RecoverySecrets secrets,
                       AuthRateLimits limits, @Qualifier("recoveryDelivery") TaskExecutor delivery) {
        this.recovery = recovery;
        this.mail = mail;
        this.secrets = secrets;
        this.limits = limits;
        this.delivery = delivery;
    }

    @PostMapping({"/forgot-password", "/resend-otp"})
    @ResponseStatus(HttpStatus.ACCEPTED)
    Accepted requestCode(@Valid @RequestBody Address input, HttpServletRequest request) {
        ensureConfigured();
        String email = AccountService.canonical(input.email());
        limits.check("recovery-request", request.getRemoteAddr(), email, 30, 5);
        try {
            delivery.execute(() -> {
                try {
                    recovery.issue(email).ifPresent(message -> mail.send(message.address(), message.code()));
                } catch (RuntimeException failure) {
                    // Mail exceptions can contain the full message and recipient.
                    LOG.warn("Password recovery delivery could not be processed");
                }
            });
        } catch (TaskRejectedException failure) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Email recovery is busy. Try again later.");
        }
        return new Accepted("If this address is registered, a verification code can arrive by email.",
                RecoveryService.OTP_LIFETIME.toSeconds(), RecoveryService.RESEND_COOLDOWN.toSeconds());
    }

    @PostMapping("/verify-otp")
    ResponseEntity<Authorization> verify(@Valid @RequestBody Verify input, HttpServletRequest request) {
        ensureConfigured();
        String email = AccountService.canonical(input.email());
        limits.check("recovery-verify", request.getRemoteAddr(), email, 80, 20);
        String token = recovery.verify(email, input.code()).orElseThrow(() -> new ResponseStatusException(
                HttpStatus.BAD_REQUEST, "The code is invalid or expired. Check it or request a new code."));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Authorization(token));
    }

    @PostMapping("/reset-password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void reset(@Valid @RequestBody Reset input, HttpServletRequest request) {
        ensureConfigured();
        String email = AccountService.canonical(input.email());
        limits.check("recovery-reset", request.getRemoteAddr(), email, 40, 10);
        AccountService.validatePassword(input.password(), input.confirmPassword());
        if (!recovery.reset(email, input.token(), input.password())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Reset authorization is invalid or expired. Request a new code.");
        }
    }

    private void ensureConfigured() {
        if (!mail.configured() || !secrets.configured()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Password recovery email is unavailable until mail setup is complete.");
        }
    }

    record Address(@NotBlank @Email @Size(max = 254) String email) {}
    record Verify(@NotBlank @Email @Size(max = 254) String email,
                  @NotBlank @Pattern(regexp = "[0-9]{6}") String code) {}
    record Reset(@NotBlank @Email @Size(max = 254) String email,
                 @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43}") String token,
                 @NotBlank @Size(max = 256) String password, @NotBlank @Size(max = 256) String confirmPassword) {}
    record Accepted(String message, long expiresIn, long resendIn) {}
    record Authorization(String token) {}
}
