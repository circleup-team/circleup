package com.circleup.auth.config;

import com.circleup.auth.exception.SecurityApiErrorHandlers;
import com.circleup.common.security.ApisixGatewayTrustVerifier;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Auth Service Spring Security configuration extending {@link SecurityConfigBase}.
 * Exposes public authentication endpoints while keeping {@code /api/v1/auth/logout},
 * rules endpoints, and {@code /api/v1/admin/**} protected and gateway trust fail-closed.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class AuthSecurityConfig extends SecurityConfigBase {

    @Override
    protected String[] publicEndpoints() {
        return new String[]{
                "/api/v1/auth/register",
                "/api/v1/auth/login",
                "/api/v1/auth/google",
                "/api/v1/auth/google/complete",
                "/api/v1/auth/password/forgot",
                "/api/v1/auth/password/reset",
                "/api/v1/auth/refresh",
                "/api/v1/auth/public-key",
                "/api/v1/auth/verify"
        };
    }

    @Bean
    public GatewayHeaderFilter gatewayHeaderFilter(
            SecurityApiErrorHandlers errorHandlers, @Value("${circleup.certs.dir:}") String certsDir) {
        return new GatewayHeaderFilter(ApisixGatewayTrustVerifier.fromDirectory(
                certsDir.isBlank() ? null : Path.of(certsDir)), errorHandlers);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            GatewayHeaderFilter gatewayHeaderFilter,
            SecurityApiErrorHandlers errorHandlers
    ) throws Exception {
        return buildSecurityFilterChain(http, gatewayHeaderFilter, errorHandlers, errorHandlers);
    }
}
