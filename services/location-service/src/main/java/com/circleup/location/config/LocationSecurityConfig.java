package com.circleup.location.config;

import com.circleup.common.error.ApiError;
import com.circleup.location.rules.LocationError;
import com.circleup.common.security.GatewayHeaderFilter;
import com.circleup.common.security.SecurityConfigBase;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import com.circleup.common.security.ApisixGatewayTrustVerifier;
import java.nio.file.Path;
import org.springframework.beans.factory.annotation.Value;
import tools.jackson.databind.ObjectMapper;

@Configuration
@EnableWebSecurity
@EnableMethodSecurity
public class LocationSecurityConfig extends SecurityConfigBase {
    @Override
    protected String[] publicEndpoints() {
        return new String[]{"/actuator/health"};
    }

    @Bean
    AuthenticationEntryPoint entryPoint(ObjectMapper mapper) {
        return (req, res, ex) -> error(mapper, req, res, HttpStatus.UNAUTHORIZED);
    }

    @Bean
    GatewayHeaderFilter gatewayHeaderFilter(AuthenticationEntryPoint entryPoint,
            @Value("${circleup.certs.dir:}") String dir) {
        return new GatewayHeaderFilter(ApisixGatewayTrustVerifier.fromDirectory(
                dir.isBlank() ? null : Path.of(dir)), entryPoint);
    }

    @Bean
    SecurityFilterChain locationChain(HttpSecurity http, GatewayHeaderFilter filter,
                                      AuthenticationEntryPoint entryPoint, ObjectMapper mapper) throws Exception {
        return buildSecurityFilterChain(http, filter, entryPoint,
                (req, res, ex) -> error(mapper, req, res, HttpStatus.FORBIDDEN));
    }

    private static void error(ObjectMapper json, HttpServletRequest req, HttpServletResponse res,
                              HttpStatus status) throws IOException {
        res.setStatus(status.value());
        res.setContentType("application/json");
        ApiError error = ApiError.of(status, status.getReasonPhrase(), req.getRequestURI());
        json.writeValue(res.getOutputStream(), LocationError.from(error));
    }
}
