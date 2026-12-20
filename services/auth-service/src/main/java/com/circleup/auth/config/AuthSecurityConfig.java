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
 * Keeps gateway identity verification fail-closed until team-approved APISIX trust is configured.
 */
@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class AuthSecurityConfig extends SecurityConfigBase {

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

