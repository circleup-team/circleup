package com.circleup.chat.config;

import com.circleup.chat.exception.SecurityErrorHandlers;
import com.circleup.common.security.ApisixGatewayTrustVerifier;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Chat Service has no public endpoints, so the defaults of {@link SecurityConfigBase} apply:
 * {@code /api/v1/admin/**} is for admins, everything else for signed-in users.
 */
@Configuration
@EnableWebSecurity
public class ChatSecurityConfig extends SecurityConfigBase {

    /**
     * Trusts X-User-* headers only on requests that come over HTTPS with the APISIX client
     * certificate (signed by the CircleUp CA), as the other services do. Without the CA under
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
