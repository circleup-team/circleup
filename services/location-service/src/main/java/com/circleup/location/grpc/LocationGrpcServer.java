package com.circleup.location.grpc;

import com.circleup.common.grpc.MtlsServerConfig;
import io.grpc.Server;
import java.io.IOException;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;

@Component
public class LocationGrpcServer implements SmartLifecycle {
    private final LocationGrpcService service;
    private final Path certs;
    private final int port;
    private volatile Server server;

    public LocationGrpcServer(LocationGrpcService service, @Value("${circleup.certs.dir}") String certs,
                              @Value("${circleup.grpc.port:9085}") int port) {
        if (port < 0 || port > 65535 || certs.isBlank()) {
            throw new IllegalArgumentException("Invalid Location gRPC configuration");
        }
        this.service = service;
        this.certs = Path.of(certs);
        this.port = port;
    }

    @Override
    public synchronized void start() {
        if (server != null) {
            return;
        }
        Server candidate = MtlsServerConfig.fromServiceDirectory(certs, "location-service")
                .createServerBuilder(port).addService(io.grpc.ServerInterceptors.intercept(service, new GroupCleanupGuard())).build();
        try {
            server = candidate.start();
        } catch (IOException | RuntimeException ex) {
            candidate.shutdownNow();
            throw new IllegalStateException("Cannot start Location gRPC with mandatory mTLS", ex);
        }
    }

    @Override
    public synchronized void stop() {
        if (server == null) {
            return;
        }
        try {
            if (!server.shutdown().awaitTermination(10, TimeUnit.SECONDS)) {
                server.shutdownNow();
            }
        } catch (InterruptedException ex) {
            server.shutdownNow();
            Thread.currentThread().interrupt();
        } finally {
            server = null;
        }
    }

    @Override
    public boolean isRunning() {
        return server != null;
    }

    public int boundPort() {
        return server.getPort();
    }
}
