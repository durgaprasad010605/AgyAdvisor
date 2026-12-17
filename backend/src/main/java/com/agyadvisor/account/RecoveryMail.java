package com.agyadvisor.account;

import jakarta.mail.MessagingException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;

import java.io.UnsupportedEncodingException;
import java.nio.charset.StandardCharsets;

@Profile("!ui")
@Component
class RecoveryMail {
    private final JavaMailSender mail;
    private final String from;
    private final String fromName;
    private final boolean configured;

    RecoveryMail(JavaMailSender mail, @Value("${app.mail-from-name}") String fromName,
                 @Value("${spring.mail.username}") String username,
                 @Value("${spring.mail.password}") String password) {
        this.mail = mail;
        this.from = username;
        this.fromName = fromName;
        configured = !username.isBlank() && !password.isBlank();
    }

    boolean configured() { return configured; }

    void send(String recipient, String code) {
        var message = mail.createMimeMessage();
        String text = """
                AgyAdvisor
                Password reset verification

                Your verification code is %s.

                Enter this code in AgyAdvisor within 5 minutes of the request. Keep the code private.
                If you did not request a password reset, ignore this email. Your password will stay the same.
                """.formatted(code);
        try {
            var helper = new MimeMessageHelper(message, StandardCharsets.UTF_8.name());
            helper.setFrom(from, fromName);
            helper.setTo(recipient);
            helper.setSubject("AgyAdvisor | Password reset verification");
            helper.setText(text);
        } catch (MessagingException | UnsupportedEncodingException failure) {
            throw new MailPreparationException(failure);
        }
        mail.send(message);
    }
}
