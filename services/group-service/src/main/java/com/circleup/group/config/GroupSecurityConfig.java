package com.circleup.group.config;

import com.circleup.common.security.ApisixGatewayTrustVerifier;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AuthorizeHttpRequestsConfigurer;
import org.springframework.security.web.SecurityFilterChain;

/**
 * Stateless security configuration for Group Service using {@link SecurityConfigBase} and
 * restricting {@code /api/admin/**} endpoints to {@code ADMIN}.
 */
@Configuration
@EnableWebSecurity
public class GroupSecurityConfig extends SecurityConfigBase {

    @Bean
    public GatewayHeaderFilter gatewayHeaderFilter(
            GroupSecurityErrorHandlers errorHandlers,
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
            GroupSecurityErrorHandlers errorHandlers
    ) throws Exception {
        return buildSecurityFilterChain(http, gatewayHeaderFilter, errorHandlers, errorHandlers);
    }

    @Override
    protected void customizeAuthorization(
            AuthorizeHttpRequestsConfigurer<HttpSecurity>.AuthorizationManagerRequestMatcherRegistry auth
    ) {
        auth.requestMatchers(HttpMethod.GET, "/api/invites/*").permitAll();
        auth.requestMatchers("/api/admin/**").hasRole("ADMIN");
    }
}
