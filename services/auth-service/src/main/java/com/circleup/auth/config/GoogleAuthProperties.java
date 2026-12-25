package com.circleup.auth.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings for "Sign in with Google". {@code clientId} is the public OAuth client id (not a secret);
 * when it is blank the feature is off and the endpoints answer 503.
 */
@ConfigurationProperties(prefix = "circleup.auth.google")
public record GoogleAuthProperties(String clientId, String jwksUri, Duration signupTokenTtl) {

    public GoogleAuthProperties {
        clientId = clientId == null ? "" : clientId.trim();
        jwksUri = (jwksUri == null || jwksUri.isBlank()) ? "https://www.googleapis.com/oauth2/v3/certs" : jwksUri.trim();
        signupTokenTtl = signupTokenTtl == null ? Duration.ofMinutes(10) : signupTokenTtl;
        if (signupTokenTtl.isZero() || signupTokenTtl.isNegative()) {
            throw new IllegalArgumentException("signupTokenTtl must be positive");
        }
    }
}
