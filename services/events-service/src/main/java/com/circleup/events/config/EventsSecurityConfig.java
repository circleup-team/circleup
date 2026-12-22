package com.circleup.events.config;

import com.circleup.common.security.ApisixGatewayTrustVerifier;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import com.circleup.events.exception.SecurityErrorHandlers;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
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

    /**
     * Trusts X-User-* headers only on requests that come over HTTPS with the APISIX client
     * certificate (signed by the CircleUp CA), as Group and Auth Service do. Without the CA under
     * {@code circleup.certs.dir} (tests, a plain local run) every such request is rejected.
     */
    @Bean
    public GatewayHeaderFilter gatewayHeaderFilter(
            SecurityErrorHandlers errorHandlers,
            @Value("${circleup.certs.dir:}") String certsDir
    ) {
        return new GatewayHeaderFilter(
                ApisixGatewayTrustVerifier.fromDirectory(certsDir.isBlank() ? null : Path.of(certsDir)),
                errorHandlers
        );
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
