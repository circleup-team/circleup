package com.circleup.group.grpc;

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
 * Manages the Spring Boot lifecycle of the Group Service mandatory mTLS gRPC server on
 * {@code circleup.grpc.port} (default {@code 9087}) using shared {@link MtlsServerConfig}.
 */
@Component
@EnableConfigurationProperties(GroupGrpcProperties.class)
@ConditionalOnProperty(prefix = "circleup.grpc", name = "enabled", havingValue = "true", matchIfMissing = true)
public class GroupGrpcServerLifecycle implements SmartLifecycle, DisposableBean {

    public static final String SERVICE_NAME = "group-service";
    private static final Logger log = LoggerFactory.getLogger(GroupGrpcServerLifecycle.class);

    private final GroupGrpcService groupGrpcService;
    private final GroupGrpcProperties grpcProperties;
    private final Path certsDir;
    private final Object lifecycleMonitor = new Object();

    private volatile Server server;
    private volatile boolean running;
    private volatile int boundPort = -1;

    public GroupGrpcServerLifecycle(
            GroupGrpcService groupGrpcService,
            GroupGrpcProperties grpcProperties,
            @Value("${circleup.certs.dir:/etc/circleup/certs}") String certsDir
    ) {
        this.groupGrpcService = Objects.requireNonNull(groupGrpcService, "groupGrpcService must not be null");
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
                log.debug("Group gRPC mTLS server already started on port {}; skipping duplicate start", boundPort);
                return;
            }

            int configuredPort = grpcProperties.resolvedPort();
            Server candidate = null;
            try {
                MtlsServerConfig mtlsConfig = resolveMtlsConfig();
                candidate = mtlsConfig.createServerBuilder(configuredPort)
                        .addService(groupGrpcService)
                        .build();
                candidate.start();
                this.server = candidate;
                this.boundPort = candidate.getPort();
                this.running = true;
                log.info("Started Group gRPC mTLS server on port {}", boundPort);
            } catch (IOException | RuntimeException ex) {
                if (candidate != null) {
                    candidate.shutdownNow();
                }
                this.server = null;
                this.boundPort = -1;
                this.running = false;
                throw new IllegalStateException(
                        "Failed to start mandatory mTLS gRPC server for service '" + SERVICE_NAME
                                + "' on port " + configuredPort,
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
                log.warn("Group gRPC server did not terminate within {} ms; forcing shutdown", timeoutMillis);
                activeServer.shutdownNow();
            } else {
                log.info("Group gRPC mTLS server shut down cleanly");
            }
        } catch (InterruptedException ex) {
            activeServer.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public void stop(Runnable callback) {
        stop();
        callback.run();
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    @Override
    public boolean isAutoStartup() {
        return grpcProperties.isEnabled();
    }

    @Override
    public void destroy() {
        stop();
    }

    public int getPort() {
        return boundPort;
    }

    MtlsServerConfig resolveMtlsConfig() {
        GroupGrpcProperties.Tls tls = grpcProperties.tls();
        if (tls.hasAnyPath()) {
            if (!tls.hasAllPaths()) {
                throw new IllegalArgumentException(
                        "All three explicit TLS paths (cert-path, key-path, ca-path) must be configured together"
                );
            }
            return new MtlsServerConfig(
                    Path.of(tls.certPath().trim()),
                    Path.of(tls.keyPath().trim()),
                    Path.of(tls.caPath().trim())
            );
        }
        return MtlsServerConfig.fromServiceDirectory(certsDir, SERVICE_NAME);
    }
}
