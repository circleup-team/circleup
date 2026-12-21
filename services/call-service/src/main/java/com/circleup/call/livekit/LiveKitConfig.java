package com.circleup.call.livekit;

import java.time.Clock;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(LiveKitProperties.class)
public class LiveKitConfig {

    @Bean
    public LiveKitTokenSigner liveKitTokenSigner(LiveKitProperties properties, JsonMapper jsonMapper) {
        return new LiveKitTokenSigner(properties.apiKey(), properties.apiSecret(), jsonMapper, Clock.systemUTC());
    }

    @Bean
    public LiveKitRoomClient liveKitRoomClient(
            LiveKitProperties properties,
            LiveKitTokenSigner signer,
            JsonMapper jsonMapper
    ) {
        return new LiveKitRoomClient(properties, signer, jsonMapper);
    }
}
