package com.circleup.auth.config;

import com.circleup.auth.exception.SecurityApiErrorHandlers;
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
                "/api/v1/auth/refresh",
                "/api/v1/auth/public-key",
                "/api/v1/auth/verify"
        };
    }

    @Bean
    public GatewayHeaderFilter gatewayHeaderFilter(SecurityApiErrorHandlers errorHandlers) {
        return new GatewayHeaderFilter(GatewayHeaderFilter.GatewayTrustVerifier.FAIL_CLOSED, errorHandlers);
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
