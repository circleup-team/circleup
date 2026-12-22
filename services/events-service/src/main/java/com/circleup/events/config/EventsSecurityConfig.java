package com.circleup.events.config;

import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import com.circleup.events.exception.SecurityErrorHandlers;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Events Service has no public endpoints, so the defaults of {@link SecurityConfigBase} apply.
 */
@Configuration
@EnableWebSecurity
public class EventsSecurityConfig extends SecurityConfigBase {

    /** Rejects every request with X-User-* headers until the team agrees how services verify the gateway. */
    @Bean
    public GatewayHeaderFilter gatewayHeaderFilter(SecurityErrorHandlers errorHandlers) {
        return new GatewayHeaderFilter(GatewayHeaderFilter.GatewayTrustVerifier.FAIL_CLOSED, errorHandlers);
    }

    @Bean
    public SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            GatewayHeaderFilter gatewayHeaderFilter,
            SecurityErrorHandlers errorHandlers
    ) throws Exception {
        return buildSecurityFilterChain(http, gatewayHeaderFilter, errorHandlers, errorHandlers);
    }
}
