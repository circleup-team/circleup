package com.circleup.auth.service;

import com.circleup.auth.config.PasswordResetProperties;
import java.util.Objects;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/**
 * Sends the reset link by e-mail. The link is a secret, so it is never logged, except in the
 * {@code dev} profile when no mail server is set up.
 */
@Service
@EnableConfigurationProperties(PasswordResetProperties.class)
public class PasswordResetMailer {

    private static final Logger log = LoggerFactory.getLogger(PasswordResetMailer.class);

    private final ObjectProvider<JavaMailSender> mailSender;
    private final PasswordResetProperties properties;
    private final Environment environment;
    private final String smtpHost;

    public PasswordResetMailer(
            ObjectProvider<JavaMailSender> mailSender,
            PasswordResetProperties properties,
            Environment environment,
            @Value("${spring.mail.host:}") String smtpHost
    ) {
        this.mailSender = Objects.requireNonNull(mailSender, "mailSender must not be null");
        this.properties = Objects.requireNonNull(properties, "properties must not be null");
        this.environment = Objects.requireNonNull(environment, "environment must not be null");
        this.smtpHost = smtpHost == null ? "" : smtpHost.trim();
    }

    public void send(UUID userId, String name, String email, boolean hasPassword, String token) {
        String link = properties.frontendUrl() + "/reset-password?token=" + token;
        JavaMailSender sender = smtpHost.isEmpty() ? null : mailSender.getIfAvailable();
        if (sender == null) {
            if (environment.acceptsProfiles(Profiles.of("dev"))) {
                log.info("reset link generated userId={} link={}", userId, link);
            } else {
                log.warn("reset link generated userId={}, but mail is not configured (SMTP_HOST)", userId);
            }
            return;
        }
        SimpleMailMessage message = new SimpleMailMessage();
        message.setFrom(properties.mailFrom());
        message.setTo(email);
        message.setSubject(hasPassword ? "Reset your CircleUp password" : "Set a password for CircleUp");
        message.setText(body(name, hasPassword, link));
        try {
            sender.send(message);
            log.info("password reset e-mail sent userId={}", userId);
        } catch (MailException ex) {
            // The exception text can hold the address or the message, so only its type is logged.
            log.error("password reset e-mail failed userId={} cause={}", userId, ex.getClass().getSimpleName());
        }
    }

    private String body(String name, boolean hasPassword, String link) {
        String intro = hasPassword
                ? """
                  We got a request to reset your CircleUp password. Open this link to choose a new one:"""
                : """
                  We got a request to reset your CircleUp password. You sign in to CircleUp with Google, \
                  so your account has no password yet. You can keep using "Continue with Google".

                  If you also want to sign in with your email, set a password here:""";
        return """
                Hi %s,

                %s

                %s

                The link works once and for %d minutes. Setting a password signs you out on every device.

                If you didn't ask for this, you can ignore this email. Nothing has changed.

                CircleUp
                """.formatted(name, intro, link, properties.tokenTtl().toMinutes());
    }
}
