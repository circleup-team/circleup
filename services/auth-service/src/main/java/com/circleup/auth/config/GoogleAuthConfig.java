package com.circleup.auth.config;

import com.circleup.auth.service.GoogleIdTokenVerifier;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

/**
 * Wires the Google ID-token verifier. The Google decoder is created inside the verifier bean and is
 * deliberately not exposed as a {@link JwtDecoder} bean, so it can never be used for CircleUp tokens.
 */
@Configuration
@EnableConfigurationProperties(GoogleAuthProperties.class)
public class GoogleAuthConfig {

    @Bean
    public GoogleIdTokenVerifier googleIdTokenVerifier(GoogleAuthProperties properties) {
        JwtDecoder decoder = properties.clientId().isBlank()
                ? token -> {
                    throw new IllegalStateException("Google sign-in is not configured");
                }
                : NimbusJwtDecoder.withJwkSetUri(properties.jwksUri())
                        .jwsAlgorithm(SignatureAlgorithm.RS256)
                        .build();
        return new GoogleIdTokenVerifier(properties.clientId(), decoder);
    }
}
