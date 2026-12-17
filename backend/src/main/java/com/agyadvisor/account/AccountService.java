package com.agyadvisor.account;

import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.Locale;

import static com.agyadvisor.account.AccountDtos.*;

@org.springframework.context.annotation.Profile("!ui")
@Service
class AccountService {
    private final Students students;
    private final PasswordEncoder passwords;
    private final PasswordRecoveries recoveries;
    private final String missingAccountHash;

    AccountService(Students students, PasswordEncoder passwords, PasswordRecoveries recoveries) {
        this.students = students;
        this.passwords = passwords;
        this.recoveries = recoveries;
        this.missingAccountHash = passwords.encode(java.util.UUID.randomUUID().toString());
    }

    @Transactional
    Student register(Registration input) {
        validatePassword(input.password(), input.confirmPassword());
        var student = new Student();
        apply(student, new Personal(input.name(), input.phone(), input.email(), input.username()));
        student.passwordHash = passwords.encode(input.password());
        return students.saveAndFlush(student);
    }

    @Transactional
    Student login(Login input) {
        String identifier = canonical(input.identifier());
        var student = (identifier.contains("@") ? students.lockByEmail(identifier) : students.lockByUsername(identifier)).orElse(null);
        boolean valid = passwords.matches(input.password(), student == null ? missingAccountHash : student.passwordHash);
        if (!valid || student == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Check your username or email and password");
        if (passwords.upgradeEncoding(student.passwordHash)) student.passwordHash = passwords.encode(input.password());
        return student;
    }

    @Transactional(readOnly = true)
    User get(long id) {
        return view(require(id));
    }

    @Transactional
    User update(long id, Personal input) {
        var student = lock(id);
        String previousEmail = student.email;
        apply(student, input);
        if (!previousEmail.equals(student.email)) recoveries.deleteById(id);
        students.flush();
        return view(student);
    }

    @Transactional
    void changePassword(long id, PasswordChange input) {
        var student = lock(id);
        if (!passwords.matches(input.currentPassword(), student.passwordHash)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Current password is incorrect");
        }
        validatePassword(input.password(), input.confirmPassword());
        student.passwordHash = passwords.encode(input.password());
        recoveries.deleteById(id);
    }

    Student lock(long id) {
        return students.lockById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Account unavailable"));
    }

    Student require(long id) {
        return students.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Account unavailable"));
    }

    static User view(Student student) {
        return new User(student.name, student.phone, student.email, student.username, student.onboardingStep, student.onboarded);
    }

    private void apply(Student student, Personal input) {
        String email = canonical(input.email());
        String username = canonical(input.username());
        students.findByEmail(email).filter(other -> !other.id.equals(student.id)).ifPresent(other -> {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This email address is already registered");
        });
        students.findByUsername(username).filter(other -> !other.id.equals(student.id)).ifPresent(other -> {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This username is already taken");
        });
        student.name = input.name().strip();
        student.phone = input.phone();
        student.email = email;
        student.username = username;
    }

    static void validatePassword(String password, String confirmation) {
        if (!password.equals(confirmation)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Passwords must match");
        if (password.codePointCount(0, password.length()) < 12) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Use at least 12 characters");
        }
    }

    static String canonical(String value) {
        return value.strip().toLowerCase(Locale.ROOT);
    }
}
