package com.circleup.auth.grpc.server;

import com.circleup.auth.config.GrpcProperties;
import com.circleup.common.grpc.MtlsServerConfig;
import io.grpc.Server;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Objects;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.DisposableBean;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

/**
 * Manages the Spring Boot lifecycle of the Auth Service mutual-TLS gRPC server on
 * {@code circleup.grpc.port} (default {@code 9081}) using shared {@link MtlsServerConfig}.
 *
 * <p>Mutual TLS is mandatory with no plaintext fallback. Tests without certificates must disable
 * server bootstrap explicitly via {@code circleup.grpc.enabled=false}.
 */
@Component
@EnableConfigurationProperties(GrpcProperties.class)
@ConditionalOnProperty(prefix = "circleup.grpc", name = "enabled", havingValue = "true", matchIfMissing = true)
public class AuthGrpcServerLifecycle implements SmartLifecycle, DisposableBean {

    public static final String SERVICE_NAME = "auth-service";
    private static final Logger log = LoggerFactory.getLogger(AuthGrpcServerLifecycle.class);

    private final AuthGrpcService authGrpcService;
    private final GrpcProperties grpcProperties;
    private final Path certsDir;
    private final Object lifecycleMonitor = new Object();

    private volatile Server server;
    private volatile boolean running;
    private volatile int boundPort = -1;

    public AuthGrpcServerLifecycle(
            AuthGrpcService authGrpcService,
            GrpcProperties grpcProperties,
            @Value("${circleup.certs.dir:/etc/circleup/certs}") String certsDir
    ) {
        this.authGrpcService = Objects.requireNonNull(authGrpcService, "authGrpcService must not be null");
        this.grpcProperties = Objects.requireNonNull(grpcProperties, "grpcProperties must not be null");
        if (certsDir == null || certsDir.isBlank()) {
            throw new IllegalArgumentException("circleup.certs.dir must not be blank");
        }
        this.certsDir = Path.of(certsDir.trim());
    }

    @Override
    public void start() {
        synchronized (lifecycleMonitor) {
            if (running || server != null) {
                log.debug("Auth gRPC mTLS server already started on port {}; skipping duplicate start", boundPort);
                return;
            }

            int configuredPort = grpcProperties.resolvedPort();
            Server candidate = null;
            try {
                MtlsServerConfig mtlsConfig = MtlsServerConfig.fromServiceDirectory(certsDir, SERVICE_NAME);
                candidate = mtlsConfig.createServerBuilder(configuredPort)
                        .addService(authGrpcService)
                        .build();
                candidate.start();
                this.server = candidate;
                this.boundPort = candidate.getPort();
                this.running = true;
                log.info("Started Auth gRPC mTLS server on port {} using certs directory {}", boundPort, certsDir);
            } catch (IOException | RuntimeException ex) {
                if (candidate != null) {
                    candidate.shutdownNow();
                }
                this.server = null;
                this.boundPort = -1;
                this.running = false;
                throw new IllegalStateException(
                        "Failed to start mandatory mTLS gRPC server for service '" + SERVICE_NAME
                                + "' on port " + configuredPort + " with certs dir " + certsDir,
                        ex
                );
            }
        }
    }

    @Override
    public void stop() {
        Server activeServer;
        synchronized (lifecycleMonitor) {
            activeServer = this.server;
            this.running = false;
            this.server = null;
            this.boundPort = -1;
        }
        if (activeServer == null) {
            return;
        }

        long timeoutMillis = Math.max(1L, grpcProperties.shutdownTimeout().toMillis());
        activeServer.shutdown();
        try {
            if (!activeServer.awaitTermination(timeoutMillis, TimeUnit.MILLISECONDS)) {
                log.warn("Auth gRPC server did not terminate within {} ms; forcing shutdown", timeoutMillis);
                activeServer.shutdownNow();
            } else {
                log.info("Auth gRPC mTLS server shut down cleanly");
            }
        } catch (InterruptedException ex) {
            activeServer.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public void stop(Runnable callback) {
        try {
            stop();
        } finally {
            callback.run();
        }
    }

    @Override
    public void destroy() {
        stop();
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    @Override
    public boolean isAutoStartup() {
        return true;
    }

    @Override
    public int getPhase() {
        return Integer.MAX_VALUE - 100;
    }

    /**
     * Returns the bound TCP port once started, or {@code -1} when stopped.
     */
    public int getPort() {
        return boundPort;
    }
}

