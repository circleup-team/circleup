package com.circleup.location.config;

import java.time.Clock;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class LocationRulesConfig {
    @Bean
    Clock locationClock() {
        return Clock.systemUTC();
    }
}
