package com.circleup.events.grpc.server;

import com.circleup.common.grpc.MtlsServerConfig;
import io.grpc.Server;
import java.io.IOException;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/**
 * Runs the gRPC server of {@code events.proto} on {@code circleup.grpc.port} (9084) with mutual TLS
 * and the {@code events-service} certificate. There is no plaintext fallback: a client must present
 * a certificate of the CircleUp CA. Tests without certificates set {@code circleup.grpc.enabled=false}.
 */
@Component
@EnableConfigurationProperties(EventsGrpcProperties.class)
@ConditionalOnProperty(prefix = "circleup.grpc", name = "enabled", havingValue = "true", matchIfMissing = true)
public class EventsGrpcServerLifecycle implements SmartLifecycle {

    public static final String SERVICE_NAME = "events-service";

    private static final Logger log = LoggerFactory.getLogger(EventsGrpcServerLifecycle.class);

    private final EventsGrpcService grpcService;
    private final EventsGrpcProperties properties;
    private final Path certsDir;
    private final Object monitor = new Object();

    private volatile Server server;

    public EventsGrpcServerLifecycle(
            EventsGrpcService grpcService,
            EventsGrpcProperties properties,
            @Value("${circleup.certs.dir}") String certsDir
    ) {
        if (certsDir == null || certsDir.isBlank()) {
            throw new IllegalArgumentException("circleup.certs.dir must not be blank");
        }
        this.grpcService = grpcService;
        this.properties = properties;
        this.certsDir = Path.of(certsDir.trim());
    }

    @Override
    public void start() {
        synchronized (monitor) {
            if (server != null) {
                return;
            }
            Server candidate = null;
            try {
                candidate = MtlsServerConfig.fromServiceDirectory(certsDir, SERVICE_NAME)
                        .createServerBuilder(properties.port())
                        .addService(grpcService)
                        .build()
                        .start();
                server = candidate;
                log.info("Events gRPC mTLS server listening on port {}", candidate.getPort());
            } catch (IOException | RuntimeException ex) {
                if (candidate != null) {
                    candidate.shutdownNow();
                }
                throw new IllegalStateException("Could not start the mTLS gRPC server of " + SERVICE_NAME
                        + " on port " + properties.port() + " with the certificates in " + certsDir, ex);
            }
        }
    }

    @Override
    public void stop() {
        Server stopping;
        synchronized (monitor) {
            stopping = server;
            server = null;
        }
        if (stopping == null) {
            return;
        }
        stopping.shutdown();
        try {
            if (!stopping.awaitTermination(properties.shutdownTimeout().toMillis(), TimeUnit.MILLISECONDS)) {
                log.warn("Events gRPC server did not stop within {}; forcing it", properties.shutdownTimeout());
                stopping.shutdownNow();
            }
        } catch (InterruptedException ex) {
            stopping.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public boolean isRunning() {
        return server != null;
    }

    /** Late, so the services it calls are ready; it stops early for the same reason. */
    @Override
    public int getPhase() {
        return Integer.MAX_VALUE - 100;
    }

    /** The port the server listens on, or -1 while it is stopped. */
    public int getPort() {
        Server current = server;
        return current == null ? -1 : current.getPort();
    }
}
