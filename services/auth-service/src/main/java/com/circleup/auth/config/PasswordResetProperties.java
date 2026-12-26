package com.circleup.auth.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of "Forgot password".
 *
 * @param frontendUrl address of the web app that the e-mailed link opens; never taken from the request
 * @param mailFrom    sender of the e-mail
 * @param tokenTtl    how long a link works
 * @param rateWindow  window the two request limits are counted in
 */
@ConfigurationProperties(prefix = "circleup.auth.password-reset")
public record PasswordResetProperties(
        String frontendUrl,
        String mailFrom,
        Duration tokenTtl,
        Duration rateWindow,
        int maxPerEmail,
        int maxPerIp
) {

    public PasswordResetProperties {
        frontendUrl = frontendUrl == null || frontendUrl.isBlank()
                ? "https://localhost:5173" : frontendUrl.trim().replaceAll("/+$", "");
        mailFrom = mailFrom == null || mailFrom.isBlank() ? "CircleUp <no-reply@circleup.local>" : mailFrom.trim();
        tokenTtl = tokenTtl == null ? Duration.ofMinutes(30) : tokenTtl;
        rateWindow = rateWindow == null ? Duration.ofMinutes(15) : rateWindow;
        maxPerEmail = maxPerEmail == 0 ? 3 : maxPerEmail;
        maxPerIp = maxPerIp == 0 ? 3 : maxPerIp;
        if (!tokenTtl.isPositive() || !rateWindow.isPositive() || maxPerEmail < 0 || maxPerIp < 0) {
            throw new IllegalArgumentException("password reset times and limits must be positive");
        }
    }
}
