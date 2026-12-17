package com.agyadvisor.account;

import com.agyadvisor.security.Sessions;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import static com.agyadvisor.account.AccountDtos.*;

@org.springframework.context.annotation.Profile("!ui")
@RestController
@RequestMapping("/api")
class AccountController {
    private final AccountService accounts;
    private final Sessions sessions;
    private final AuthRateLimits limits;

    AccountController(AccountService accounts, Sessions sessions, AuthRateLimits limits) {
        this.accounts = accounts;
        this.sessions = sessions;
        this.limits = limits;
    }

    @GetMapping("/auth/csrf")
    Csrf csrf(CsrfToken token) { return new Csrf(token.getToken()); }

    @PostMapping("/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    User register(@Valid @RequestBody Registration input, HttpServletRequest request, HttpServletResponse response) {
        limits.check("register", request.getRemoteAddr(), AccountService.canonical(input.email()), 20, 5);
        var student = accounts.register(input);
        sessions.open(student.id, response);
        return AccountService.view(student);
    }

    @PostMapping("/auth/login")
    @Transactional
    User login(@Valid @RequestBody Login input, HttpServletRequest request, HttpServletResponse response) {
        limits.check("login", request.getRemoteAddr(), AccountService.canonical(input.identifier()), 50, 10);
        var student = accounts.login(input);
        sessions.open(student.id, response);
        return AccountService.view(student);
    }

    @PostMapping("/auth/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(@AuthenticationPrincipal Jwt token, HttpServletResponse response) {
        sessions.close(token.getId(), response);
    }

    @GetMapping({"/auth/me", "/auth/session", "/me"})
    User me(@AuthenticationPrincipal Jwt token) { return accounts.get(id(token)); }

    @PutMapping("/me")
    User update(@AuthenticationPrincipal Jwt token, @Valid @RequestBody Personal input) {
        return accounts.update(id(token), input);
    }

    @PutMapping("/me/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    @Transactional
    void password(@AuthenticationPrincipal Jwt token, @Valid @RequestBody PasswordChange input,
                  HttpServletResponse response) {
        long id = id(token);
        accounts.changePassword(id, input);
        sessions.revokeAll(id);
        sessions.open(id, response);
    }

    static long id(Jwt token) { return Long.parseLong(token.getSubject()); }
}
